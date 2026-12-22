import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { instagramAdapter } from '../publishers/instagram.js';
import { createAccounts } from '../accounts.js';

const JPEG = { type: 'image/jpeg', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) };
const TOKEN = 'IGAA' + 'k'.repeat(120);

// A fake Instagram API (graph.instagram.com). Records every call.
function fakeIG({ status = 'FINISHED' } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = init.method ?? 'GET';
    calls.push(`${method} ${u.pathname}`);
    const ok = (json) => ({ ok: true, status: 200, json: async () => json });
    if (u.searchParams.get('access_token') !== TOKEN && !u.pathname.endsWith('refresh_access_token')) return { ok: false, status: 400, json: async () => ({ error: { message: 'Invalid OAuth access token' } }) };
    if (u.pathname.endsWith('/me')) return ok({ user_id: '1789', username: 'biancaeast_' });
    if (u.pathname.endsWith('/1789/media') && method === 'POST') {
      assert.equal(u.searchParams.get('image_url'), 'https://photos.example/abc.jpg');
      assert.equal(u.searchParams.get('caption'), 'Hello');
      return ok({ id: 'C1' });
    }
    if (u.pathname.endsWith('/C1')) return ok({ status_code: status });
    if (u.pathname.endsWith('/1789/media_publish') && method === 'POST') { assert.equal(u.searchParams.get('creation_id'), 'C1'); return ok({ id: 'M1' }); }
    if (u.pathname.endsWith('/M1')) return ok({ permalink: 'https://www.instagram.com/p/abc/' });
    if (u.pathname.endsWith('/refresh_access_token')) { assert.equal(u.searchParams.get('grant_type'), 'ig_refresh_token'); return ok({ access_token: TOKEN, expires_in: 5184000 }); }
    throw new Error(`unexpected ${method} ${u}`);
  };
  return { calls, fetchImpl };
}
function fakeLink() {
  const removed = [];
  return { removed, share: async (m) => { assert.equal(m.type, 'image/jpeg'); return { url: 'https://photos.example/abc.jpg', remove: async () => { removed.push('abc'); } }; } };
}

test('posts one JPEG photo with its caption: container, wait until ready, publish, link back; the photo link is removed after', async () => {
  const ig = fakeIG();
  const link = fakeLink();
  const a = instagramAdapter({ token: TOKEN, userId: '1789', fetchImpl: ig.fetchImpl, photoLink: link, sleep: async () => {} });
  const r = await a.publish({ text: 'Hello', media: [JPEG] });
  assert.equal(r.url, 'https://www.instagram.com/p/abc/');
  assert.deepEqual(ig.calls.map((c) => c.replace(/\/v[\d.]+/, '')), ['POST /1789/media', 'GET /C1', 'POST /1789/media_publish', 'GET /M1']);
  assert.deepEqual(link.removed, ['abc']);
});

test('refuses what Instagram cannot take, before calling Instagram', async () => {
  const ig = fakeIG();
  const a = instagramAdapter({ token: TOKEN, userId: '1789', fetchImpl: ig.fetchImpl, photoLink: fakeLink(), sleep: async () => {} });
  await assert.rejects(a.publish({ text: 'Just words', media: [] }), /needs a photo/);
  await assert.rejects(a.publish({ text: 'x', media: [{ type: 'image/png', bytes: Buffer.from('png') }] }), /JPEG/);
  await assert.rejects(a.publish({ text: 'x', media: [JPEG, JPEG] }), /one photo/);
  await assert.rejects(a.publish({ text: 'x'.repeat(2201), media: [JPEG] }), /2,200/);
  assert.deepEqual(ig.calls, []);
});

test('without a photo link set up, it says so and posts nothing', async () => {
  const ig = fakeIG();
  const a = instagramAdapter({ token: TOKEN, userId: '1789', fetchImpl: ig.fetchImpl, photoLink: null });
  await assert.rejects(a.publish({ text: 'Hello', media: [JPEG] }), /photo link isn't set up yet/);
  assert.deepEqual(ig.calls, []);
});

test("if Instagram can't process the photo, it fails with a reason and the photo link is still removed", async () => {
  const link = fakeLink();
  const a = instagramAdapter({ token: TOKEN, userId: '1789', fetchImpl: fakeIG({ status: 'ERROR' }).fetchImpl, photoLink: link, sleep: async () => {} });
  await assert.rejects(a.publish({ text: 'Hello', media: [JPEG] }), /Instagram couldn't process the photo/);
  assert.deepEqual(link.removed, ['abc']);
});

test('connect Instagram per channel with a token from the app dashboard; it tests without posting and renews weekly', async () => {
  const DAY = 86_400_000;
  let t = new Date('2026-12-22T20:00:00Z');
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-ig-'));
  const ig = fakeIG();
  const adapters = {};
  const channels = async () => [{ id: 'instagram-myhyperfix', platform: 'instagram', brandId: 'my-hyperfix', handle: '@myhyperfix' }];
  const acc = createAccounts({ dir, env: {}, adapters, fetchImpl: ig.fetchImpl, now: () => t, channels });
  const r = await acc.connect('instagram', { token: ` ${TOKEN} ` });
  assert.deepEqual([r.connected, r.handle, r.expiresAt], [true, 'biancaeast_', new Date(t.getTime() + 60 * DAY).toISOString()]);
  assert.equal(typeof adapters.instagram?.publish, 'function');
  assert.deepEqual(ig.calls.map((c) => c.replace(/\/v[\d.]+/, '')), ['GET /me'], 'testing reads the username only');
  assert.ok(!JSON.stringify(await acc.status()).includes(TOKEN));
  const rows = (await acc.status()).filter((a) => a.platform === 'instagram');
  assert.deepEqual(rows.map((a) => [a.channel ?? 'own', a.connected]), [['own', true], ['instagram-myhyperfix', false]]);
  await assert.rejects(acc.connect('instagram-myhyperfix', { token: TOKEN }), /already connected to another channel/);
  await assert.rejects(acc.connect('instagram', { token: 'IGAAbad' + 'z'.repeat(60) }), /Instagram said: Invalid OAuth access token/);
  t = new Date(t.getTime() + 8 * DAY);
  await acc.renewDue();
  const saved = JSON.parse(await readFile(path.join(dir, 'accounts.json'), 'utf8'));
  assert.ok(saved.instagram.refreshedAt);
  assert.ok(ig.calls.some((c) => c.endsWith('/refresh_access_token')));
});

test('Settings has an Instagram form with Meta steps, a channel picker and a token field', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<form id="connect-instagram"[\s\S]*<select name="channel"[\s\S]*professional[\s\S]*instagram_business_content_publish[\s\S]*Instagram Tester[\s\S]*Generate token[\s\S]*type="password" name="token"[^>]*autocomplete="off"[\s\S]*<p id="instagram-status" role="status"/);
});
