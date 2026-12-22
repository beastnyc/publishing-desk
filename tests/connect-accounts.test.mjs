import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAccounts } from '../accounts.js';
import { createServer } from '../server.js';
import { createStore } from '../store.js';

const GOOD = 'abcd-efgh-ijkl-mnop';
// A fake Bluesky that only knows createSession. Any other call (like posting) fails the test.
function fakeBluesky({ accept = true } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(String(url));
    assert.match(String(url), /com\.atproto\.server\.createSession$/, 'only signs in, never posts');
    const body = JSON.parse(init.body);
    const ok = accept && body.password === GOOD;
    return { ok, status: ok ? 200 : 401, json: async () => (ok ? { did: 'did:plc:me', handle: 'biancaeast.com', accessJwt: 't' } : { error: 'AuthenticationRequired', message: 'Invalid identifier or password' }) };
  };
  return { calls, fetchImpl };
}

test('connect Bluesky: tests the sign-in (posts nothing), saves it outside git, never shows the password back', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-acct-'));
  const bs = fakeBluesky();
  const adapters = {};
  const acc = createAccounts({ dir, env: {}, fetchImpl: bs.fetchImpl, adapters, now: () => new Date('2026-12-22T16:00:00Z') });
  const r = await acc.connect('bluesky', { handle: '@biancaeast.com', appPassword: GOOD });
  assert.deepEqual(r, { platform: 'bluesky', connected: true, handle: 'biancaeast.com', source: 'desk', checkedAt: '2026-12-22T16:00:00.000Z' });
  assert.equal(bs.calls.length, 1);
  assert.equal(typeof adapters.bluesky?.publish, 'function', 'publishing switches on right away');
  const file = path.join(dir, 'accounts.json');
  assert.equal((await stat(file)).mode & 0o777, 0o600, 'only the Mini user can read it');
  assert.equal(JSON.parse(await readFile(file, 'utf8')).bluesky.appPassword, GOOD);
  const list = await acc.status();
  assert.ok(!JSON.stringify(list).includes(GOOD), 'status never includes the password');
});

test('a wrong password or a main password is refused and nothing is saved', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-acct-'));
  const adapters = {};
  const acc = createAccounts({ dir, env: {}, fetchImpl: fakeBluesky().fetchImpl, adapters });
  await assert.rejects(acc.connect('bluesky', { handle: 'biancaeast.com', appPassword: 'my-real-password' }), /app password/i);
  await assert.rejects(acc.connect('bluesky', { handle: 'biancaeast.com', appPassword: 'zzzz-zzzz-zzzz-zzzz' }), /Bluesky said: Invalid identifier or password/);
  await assert.rejects(acc.connect('bluesky', { handle: 'has spaces', appPassword: GOOD }), /handle/i);
  assert.equal(adapters.bluesky, undefined);
  await assert.rejects(stat(path.join(dir, 'accounts.json')));
});

test('test again and disconnect', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-acct-'));
  const adapters = {};
  const acc = createAccounts({ dir, env: {}, fetchImpl: fakeBluesky().fetchImpl, adapters });
  await acc.connect('bluesky', { handle: 'biancaeast.com', appPassword: GOOD });
  assert.equal((await acc.check('bluesky')).connected, true);
  const off = await acc.disconnect('bluesky');
  assert.equal(off.connected, false);
  assert.equal(adapters.bluesky, undefined);
  assert.equal(JSON.parse(await readFile(path.join(dir, 'accounts.json'), 'utf8')).bluesky, undefined);
});

test('a saved login is switched on at startup; one set on the Mini (env) shows as such', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-acct-'));
  await createAccounts({ dir, env: {}, fetchImpl: fakeBluesky().fetchImpl, adapters: {} }).connect('bluesky', { handle: 'biancaeast.com', appPassword: GOOD });
  const adapters = {};
  const acc = createAccounts({ dir, env: {}, fetchImpl: fakeBluesky().fetchImpl, adapters });
  await acc.ready;
  assert.equal(typeof adapters.bluesky?.publish, 'function');
  const envAcc = createAccounts({ dir: await mkdtemp(path.join(tmpdir(), 'pd-acct-')), env: { BLUESKY_HANDLE: 'x.bsky.social', BLUESKY_APP_PASSWORD: GOOD }, adapters: { bluesky: {} } });
  const s = (await envAcc.status()).find((a) => a.platform === 'bluesky');
  assert.equal(s.connected, true);
  assert.equal(s.source, 'mini');
});

test('status lists every platform, with what each needs', async () => {
  const acc = createAccounts({ dir: await mkdtemp(path.join(tmpdir(), 'pd-acct-')), env: {}, adapters: {} });
  const list = await acc.status();
  assert.deepEqual(list.map((a) => [a.platform, a.connected]), [['bluesky', false], ['threads', false], ['tiktok', false], ['instagram', false], ['substack', false]]);
});

test('API: GET /api/accounts, POST /api/accounts/bluesky, /check, DELETE', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-acct-'));
  const store = createStore({ dir });
  const adapters = {};
  const accounts = createAccounts({ dir, env: {}, fetchImpl: fakeBluesky().fetchImpl, adapters });
  const server = createServer({ store, adapters, accounts });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  try {
    assert.equal((await call('GET', '/api/accounts')).json[0].connected, false);
    const bad = await call('POST', '/api/accounts/bluesky', { handle: 'biancaeast.com', appPassword: 'nope' });
    assert.equal(bad.status, 400);
    const ok = await call('POST', '/api/accounts/bluesky', { handle: 'biancaeast.com', appPassword: GOOD });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.connected, true);
    assert.ok(!JSON.stringify(ok.json).includes(GOOD));
    assert.equal((await call('POST', '/api/accounts/bluesky/check')).json.connected, true);
    assert.equal((await call('DELETE', '/api/accounts/bluesky')).json.connected, false);
    assert.equal((await call('POST', '/api/accounts/threads', { token: 'x' })).status, 400);
  } finally { await new Promise((r) => server.close(r)); }
});

test('Settings has a Connect accounts section with steps and a password field', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<section id="view-sites"[\s\S]*<h2[^>]*>Connect accounts<\/h2>[\s\S]*id="accounts"/);
  assert.match(html, /<form id="connect-bluesky"[\s\S]*name="handle"[\s\S]*type="password" name="appPassword"[^>]*autocomplete="off"/);
  assert.match(html, /App passwords/);
});
