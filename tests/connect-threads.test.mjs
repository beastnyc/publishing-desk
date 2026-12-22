import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAccounts } from '../accounts.js';

const TOKEN = 'THAAG' + 'x'.repeat(120);
const NEW_TOKEN = 'THAAG' + 'y'.repeat(120);
const DAY = 86_400_000;
const SHORT = 'THAAS' + 'q'.repeat(120);

// A fake Threads API: /me answers for good tokens; refresh works once the token is a day old.
function fakeThreads({ refreshOk = true } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    const u = new URL(String(url));
    calls.push(u.pathname);
    assert.ok(!/threads_publish|\/threads$/.test(u.pathname), 'never posts');
    const token = u.searchParams.get('access_token');
    if (u.pathname.endsWith('/me')) {
      const ok = token === TOKEN || token === NEW_TOKEN;
      return { ok, status: ok ? 200 : 400, json: async () => (ok ? { id: '123', username: 'biancaeast_' } : { error: { message: 'Invalid OAuth access token - Cannot parse access token' } }) };
    }
    if (u.pathname.endsWith('/access_token')) {
      assert.equal(u.searchParams.get('grant_type'), 'th_exchange_token');
      const ok = u.searchParams.get('client_secret') === 'app-secret-123' && token === SHORT;
      return ok ? { ok: true, status: 200, json: async () => ({ access_token: TOKEN, token_type: 'bearer', expires_in: 5183944 }) }
        : { ok: false, status: 400, json: async () => ({ error: { message: 'Error validating client secret.' } }) };
    }
    if (u.pathname.endsWith('/refresh_access_token')) {
      assert.equal(u.searchParams.get('grant_type'), 'th_refresh_token');
      return refreshOk
        ? { ok: true, status: 200, json: async () => ({ access_token: NEW_TOKEN, token_type: 'bearer', expires_in: 60 * 86400 }) }
        : { ok: false, status: 400, json: async () => ({ error: { message: 'Token must be at least 24 hours old' } }) };
    }
    throw new Error(`unexpected ${u.pathname}`);
  };
  return { calls, fetchImpl };
}

test('connect Threads: tests the token (posts nothing), shows the username and when it runs out', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-thr-'));
  const adapters = {};
  const t0 = new Date('2026-12-22T18:00:00Z');
  const acc = createAccounts({ dir, env: {}, adapters, fetchImpl: fakeThreads({ refreshOk: false }).fetchImpl, now: () => t0 });
  const r = await acc.connect('threads', { token: `  ${TOKEN}\n` });
  assert.equal(r.connected, true);
  assert.equal(r.handle, 'biancaeast_');
  assert.equal(r.expiresAt, new Date(t0.getTime() + 60 * DAY).toISOString(), 'a new token lasts 60 days');
  assert.equal(typeof adapters.threads?.publish, 'function');
  assert.ok(!JSON.stringify(await acc.status()).includes(TOKEN), 'the token is never sent back');
  const file = path.join(dir, 'accounts.json');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).threads.token, TOKEN);
});

test('a short-lived token from the Graph API Explorer is swapped for a 60-day one with the app secret, which is not kept', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-thr-'));
  const t0 = new Date('2026-12-22T18:00:00Z');
  const acc = createAccounts({ dir, env: {}, adapters: {}, fetchImpl: fakeThreads().fetchImpl, now: () => t0 });
  const r = await acc.connect('threads', { token: SHORT, appSecret: 'app-secret-123' });
  assert.equal(r.handle, 'biancaeast_');
  assert.equal(r.expiresAt, new Date(t0.getTime() + 5183944 * 1000).toISOString());
  const raw = await readFile(path.join(dir, 'accounts.json'), 'utf8');
  assert.equal(JSON.parse(raw).threads.token, TOKEN);
  assert.ok(!raw.includes('app-secret-123'), 'the app secret is used once and not saved');
  await assert.rejects(acc.connect('threads', { token: SHORT, appSecret: 'wrong' }), /Threads said: Error validating client secret/);
});

test('a bad token is refused with Meta\'s reason and nothing is saved', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-thr-'));
  const adapters = {};
  const acc = createAccounts({ dir, env: {}, adapters, fetchImpl: fakeThreads().fetchImpl });
  await assert.rejects(acc.connect('threads', { token: 'short' }), /token/i);
  await assert.rejects(acc.connect('threads', { token: 'THAAG' + 'z'.repeat(120) }), /Threads said: Invalid OAuth access token/);
  assert.equal(adapters.threads, undefined);
  await assert.rejects(stat(path.join(dir, 'accounts.json')));
});

test('renews by itself: once the token is a week old it is swapped for a fresh 60-day one', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-thr-'));
  const adapters = {};
  let now = new Date('2026-12-22T18:00:00Z');
  const fake = fakeThreads();
  const acc = createAccounts({ dir, env: {}, adapters, fetchImpl: fake.fetchImpl, now: () => now });
  await acc.connect('threads', { token: TOKEN });
  fake.calls.length = 0;
  now = new Date(now.getTime() + 2 * DAY);
  await acc.renewDue();
  assert.deepEqual(fake.calls, [], 'not due yet');
  now = new Date(now.getTime() + 6 * DAY);
  await acc.renewDue();
  assert.ok(fake.calls.some((p) => p.endsWith('/refresh_access_token')));
  const saved = JSON.parse(await readFile(path.join(dir, 'accounts.json'), 'utf8')).threads;
  assert.equal(saved.token, NEW_TOKEN);
  assert.equal(saved.expiresAt, new Date(now.getTime() + 60 * DAY).toISOString());
  const s = (await acc.status()).find((a) => a.platform === 'threads');
  assert.equal(s.renewError, null);
});

test('a failed renewal is shown, not hidden', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-thr-'));
  let now = new Date('2026-12-22T18:00:00Z');
  const acc = createAccounts({ dir, env: {}, adapters: {}, fetchImpl: fakeThreads({ refreshOk: false }).fetchImpl, now: () => now });
  await acc.connect('threads', { token: TOKEN });
  now = new Date(now.getTime() + 8 * DAY);
  await acc.renewDue();
  const s = (await acc.status()).find((a) => a.platform === 'threads');
  assert.equal(s.connected, true);
  assert.match(s.renewError, /24 hours/);
});

test('test again and disconnect Threads', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-thr-'));
  const adapters = {};
  const acc = createAccounts({ dir, env: {}, adapters, fetchImpl: fakeThreads().fetchImpl });
  await acc.connect('threads', { token: TOKEN });
  assert.equal((await acc.check('threads')).handle, 'biancaeast_');
  assert.equal((await acc.disconnect('threads')).connected, false);
  assert.equal(adapters.threads, undefined);
});

test('Settings has a Threads form with steps and a token field', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<form id="connect-threads"[\s\S]*threads_content_publish[\s\S]*Threads Tester[\s\S]*type="password" name="token"[^>]*autocomplete="off"[\s\S]*type="password" name="appSecret"[\s\S]*<p id="threads-status" role="status"/);
});
