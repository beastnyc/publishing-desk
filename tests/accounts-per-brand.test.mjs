import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAccounts } from '../accounts.js';
import { createPublisher } from '../publisher.js';
import { fingerprint } from '../cuts.js';

// Each brand connects its own accounts. A brand's posts go out only from that brand's login.
const PW = { 'biancaeast.bsky.social': 'aaaa-bbbb-cccc-dddd', 'myhyperfix.org': 'eeee-ffff-gggg-hhhh' };
const TOKENS = { ['THAAB' + 'b'.repeat(80)]: 'biancaeast_', ['THAAH' + 'h'.repeat(80)]: 'myhyperfix', ['THAAN' + 'n'.repeat(80)]: 'myhyperfix' };
const CHANNELS = [
  { id: 'bluesky', platform: 'bluesky', brandId: null, handle: null },
  { id: 'threads', platform: 'threads', brandId: null, handle: null },
  { id: 'bluesky-myhyperfix-org', platform: 'bluesky', brandId: 'my-hyperfix', handle: '@myhyperfix.org' },
  { id: 'threads-myhyperfix', platform: 'threads', brandId: 'my-hyperfix', handle: '@myhyperfix' },
  { id: 'tiktok-myhyperfix', platform: 'tiktok', brandId: 'my-hyperfix', handle: '@myhyperfix' },
];
function fake() {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    calls.push(u.pathname);
    if (u.pathname.endsWith('createSession')) {
      const b = JSON.parse(init.body);
      const ok = PW[b.identifier] === b.password;
      return { ok, status: ok ? 200 : 401, json: async () => (ok ? { did: `did:plc:${b.identifier}`, handle: b.identifier } : { message: 'Invalid identifier or password' }) };
    }
    const t = u.searchParams.get('access_token');
    if (u.pathname.endsWith('/me')) return { ok: !!TOKENS[t], status: TOKENS[t] ? 200 : 400, json: async () => (TOKENS[t] ? { id: TOKENS[t], username: TOKENS[t] } : { error: { message: 'Invalid OAuth access token' } }) };
    if (u.pathname.endsWith('/refresh_access_token')) return { ok: true, status: 200, json: async () => ({ access_token: 'THAAN' + 'n'.repeat(80), expires_in: 5184000 }) };
    throw new Error(`unexpected call ${u}`);
  };
  return { calls, fetchImpl };
}
const setup = async (opts = {}) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-brand-acct-'));
  const adapters = {};
  const acc = createAccounts({ dir, env: {}, adapters, fetchImpl: fake().fetchImpl, channels: async () => CHANNELS, ...opts });
  return { dir, adapters, acc };
};

test('a brand connects its own Bluesky; your own Bluesky stays as it was', async () => {
  const { dir, adapters, acc } = await setup();
  await acc.connect('bluesky', { handle: 'biancaeast.bsky.social', appPassword: PW['biancaeast.bsky.social'] });
  const mine = adapters.bluesky;
  const r = await acc.connect('bluesky-myhyperfix-org', { handle: '@myhyperfix.org', appPassword: PW['myhyperfix.org'] });
  assert.equal(r.connected, true);
  assert.equal(r.handle, 'myhyperfix.org');
  assert.equal(r.channel, 'bluesky-myhyperfix-org');
  assert.equal(r.brandId, 'my-hyperfix');
  assert.equal(adapters.bluesky, mine, 'your own login is untouched');
  assert.equal(typeof adapters['bluesky-myhyperfix-org']?.publish, 'function');
  const saved = JSON.parse(await readFile(path.join(dir, 'accounts.json'), 'utf8'));
  assert.equal(saved.bluesky.handle, 'biancaeast.bsky.social');
  assert.equal(saved['bluesky-myhyperfix-org'].handle, 'myhyperfix.org');
  const list = await acc.status();
  assert.ok(!JSON.stringify(list).includes('eeee-ffff'), 'never sends a password back');
  const brandRows = list.filter((a) => a.channel);
  assert.deepEqual(brandRows.map((a) => [a.channel, a.platform, a.brandId, a.connected]), [
    ['bluesky-myhyperfix-org', 'bluesky', 'my-hyperfix', true],
    ['threads-myhyperfix', 'threads', 'my-hyperfix', false],
  ], 'one row per brand channel that can be connected here (not TikTok)');
});

test('the same login cannot be used for two brands', async () => {
  const { acc, adapters } = await setup();
  await acc.connect('bluesky', { handle: 'biancaeast.bsky.social', appPassword: PW['biancaeast.bsky.social'] });
  await assert.rejects(acc.connect('bluesky-myhyperfix-org', { handle: 'biancaeast.bsky.social', appPassword: PW['biancaeast.bsky.social'] }), /already connected to another channel/);
  assert.equal(adapters['bluesky-myhyperfix-org'], undefined);
});

test('unknown channels and platforms that cannot connect here are refused', async () => {
  const { acc } = await setup();
  await assert.rejects(acc.connect('bluesky-nobody', { handle: 'x.bsky.social', appPassword: PW['myhyperfix.org'] }), (e) => e.status === 404);
  await assert.rejects(acc.connect('tiktok-myhyperfix', {}), /can be connected from here/);
});

test('each brand has its own Threads token, renewed on its own', async () => {
  const DAY = 86_400_000;
  let t = new Date('2026-12-22T18:00:00Z');
  const { acc, adapters, dir } = await setup({ now: () => t });
  await acc.connect('threads', { token: 'THAAB' + 'b'.repeat(80) });
  const r = await acc.connect('threads-myhyperfix', { token: 'THAAH' + 'h'.repeat(80) });
  assert.equal(r.handle, 'myhyperfix');
  assert.ok(r.expiresAt);
  assert.notEqual(adapters.threads, adapters['threads-myhyperfix']);
  t = new Date(t.getTime() + 8 * DAY);
  await acc.renewDue();
  const saved = JSON.parse(await readFile(path.join(dir, 'accounts.json'), 'utf8'));
  assert.equal(saved['threads-myhyperfix'].token, 'THAAN' + 'n'.repeat(80));
  assert.ok(saved['threads-myhyperfix'].refreshedAt);
  assert.ok(saved.threads.refreshedAt, 'your own token renews too');
  const off = await acc.disconnect('threads-myhyperfix');
  assert.equal(off.connected, false);
  assert.equal(adapters['threads-myhyperfix'], undefined);
  assert.ok(adapters.threads, 'disconnecting a brand leaves yours on');
});

test('saved brand logins switch on at startup', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-brand-acct-'));
  await writeFile(path.join(dir, 'accounts.json'), JSON.stringify({
    bluesky: { handle: 'biancaeast.bsky.social', appPassword: PW['biancaeast.bsky.social'] },
    'bluesky-myhyperfix-org': { platform: 'bluesky', handle: 'myhyperfix.org', appPassword: PW['myhyperfix.org'] },
  }));
  const adapters = {};
  const acc = createAccounts({ dir, env: {}, adapters, fetchImpl: fake().fetchImpl, channels: async () => CHANNELS });
  await acc.ready;
  assert.ok(adapters.bluesky);
  assert.ok(adapters['bluesky-myhyperfix-org']);
});

test("a brand's post goes out from that brand's account only", async () => {
  const sent = [];
  const adapters = {
    bluesky: { publish: async () => { sent.push('bianca'); return { url: 'https://bsky.app/a' }; } },
    'bluesky-myhyperfix-org': { publish: async () => { sent.push('myhyperfix'); return { url: 'https://bsky.app/b' }; } },
  };
  const text = 'Hello from My Hyperfix';
  let data = { cuts: [{ id: 'c1', platform: 'bluesky-myhyperfix-org', status: 'approved', text, approvedFingerprint: fingerprint(text) },
    { id: 'c2', platform: 'threads-myhyperfix', status: 'approved', text, approvedFingerprint: fingerprint(text) }] };
  const mutate = async (fn) => fn(data);
  const p = createPublisher({ mutate, now: () => new Date(), adapters });
  assert.equal((await p.publishOne('c1')).outcome, 'published');
  assert.deepEqual(sent, ['myhyperfix']);
  const r = await p.publishOne('c2');
  assert.equal(r.outcome, 'skipped', "a brand channel with no login never falls back to yours");
  assert.deepEqual(sent, ['myhyperfix']);
});

test('the accounts API takes brand channel ids', async () => {
  const src = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(src, /\/\^\\\/api\\\/accounts\\\/\(\[a-z0-9-\]\+\)/);
  assert.match(src, /channels: async \(\) => destinationsOf\(/);
});

test('the Bluesky and Threads forms let you pick which account to connect', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<form id="connect-bluesky"[\s\S]*<select name="channel"[\s\S]*<\/form>/);
  assert.match(html, /<form id="connect-threads"[\s\S]*<select name="channel"[\s\S]*<\/form>/);
});
