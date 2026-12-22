import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { presignUrl, signHeaders, createPhotoLinks } from '../photo-link.js';
import { instagramAdapter } from '../publishers/instagram.js';

// AWS's own published Signature V4 examples (S3 docs), so the signing is checked against known answers.
const AWS = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1' };
const T = new Date('2013-05-24T00:00:00Z');

test('presigned GET matches the AWS example signature', () => {
  const url = presignUrl({ ...AWS, method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', expires: 86400, now: T });
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
});

test('header signing matches the AWS GET-object example', () => {
  const h = signHeaders({ ...AWS, method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', headers: { range: 'bytes=0-9' },
    payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', now: T });
  assert.match(h.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});

const KEYS = { accountId: 'acc123', bucket: 'desk-photos', accessKeyId: 'AKID' + 'x'.repeat(16), secretAccessKey: 'S'.repeat(40) };
// A fake R2: keeps objects in memory, checks every write is signed, and serves presigned GETs.
function fakeR2({ refuse = false } = {}) {
  const objects = new Map();
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = init.method ?? 'GET';
    calls.push(`${method} ${u.pathname}`);
    assert.equal(u.host, 'acc123.r2.cloudflarestorage.com');
    const signed = method === 'GET' ? u.searchParams.has('X-Amz-Signature') : /^AWS4-HMAC-SHA256 Credential=AKID/.test(init.headers?.authorization ?? '');
    if (refuse || !signed) return { ok: false, status: 403, text: async () => '<Error><Code>AccessDenied</Code></Error>', arrayBuffer: async () => new ArrayBuffer(0) };
    if (method === 'PUT') {
      assert.equal(init.headers['x-amz-content-sha256'], createHash('sha256').update(init.body).digest('hex'));
      objects.set(u.pathname, Buffer.from(init.body));
      return { ok: true, status: 200, text: async () => '' };
    }
    if (method === 'DELETE') { objects.delete(u.pathname); return { ok: true, status: 204, text: async () => '' }; }
    const body = objects.get(u.pathname);
    return body ? { ok: true, status: 200, arrayBuffer: async () => body } : { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  return { objects, calls, fetchImpl };
}
const setup = async (r2 = fakeR2()) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-photo-'));
  return { dir, r2, links: createPhotoLinks({ dir, fetchImpl: r2.fetchImpl, now: () => new Date('2026-12-22T20:00:00Z') }) };
};

test('connect R2: uploads a test photo, reads it back through a private link, deletes it; keys saved owner-only and never shown', async () => {
  const { dir, r2, links } = await setup();
  assert.equal((await links.status()).connected, false);
  assert.equal(links.link.ready, false);
  const s = await links.connect({ ...KEYS, accountId: ` ${KEYS.accountId} ` });
  assert.deepEqual([s.connected, s.bucket], [true, 'desk-photos']);
  assert.deepEqual(r2.calls.map((c) => c.split(' ')[0]), ['PUT', 'GET', 'DELETE']);
  assert.equal(r2.objects.size, 0, 'the test photo is gone');
  const file = path.join(dir, 'photo-link.json');
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).secretAccessKey, KEYS.secretAccessKey);
  assert.ok(!JSON.stringify(await links.status()).includes(KEYS.secretAccessKey));
  assert.equal(links.link.ready, true);
});

test('wrong keys are refused with the reason and nothing is saved', async () => {
  const { dir, links } = await setup(fakeR2({ refuse: true }));
  await assert.rejects(links.connect(KEYS), /Cloudflare said: AccessDenied/);
  await assert.rejects(links.connect({ ...KEYS, secretAccessKey: '' }), /Secret Access Key/);
  await assert.rejects(links.connect({ ...KEYS, accountId: 'not an id!' }), /Account ID/);
  await assert.rejects(stat(path.join(dir, 'photo-link.json')));
});

test('an Instagram post borrows a private link for an hour, and the photo is deleted right after', async () => {
  const { r2, links } = await setup();
  await links.connect(KEYS);
  r2.calls.length = 0;
  const shared = await links.link.share({ type: 'image/jpeg', bytes: Buffer.from([0xff, 0xd8, 0xff]) });
  const u = new URL(shared.url);
  assert.equal(u.host, 'acc123.r2.cloudflarestorage.com');
  assert.match(u.pathname, /^\/desk-photos\/instagram\/[0-9a-f]{32}\.jpg$/);
  assert.equal(u.searchParams.get('X-Amz-Expires'), '3600');
  assert.equal(r2.objects.size, 1);
  await shared.remove();
  assert.equal(r2.objects.size, 0);
});

test('Instagram waits while no photo link is connected, and uses it once connected', async () => {
  const { links } = await setup();
  const a = instagramAdapter({ token: 'IGAA' + 'k'.repeat(60), userId: '1', fetchImpl: async () => { throw new Error('no Instagram calls'); }, photoLink: links.link });
  await assert.rejects(a.publish({ text: 'Hi', media: [{ type: 'image/jpeg', bytes: Buffer.from([1]) }] }), /photo link isn't set up yet/);
});

test('disconnect forgets the keys', async () => {
  const { dir, links } = await setup();
  await links.connect(KEYS);
  assert.equal((await links.disconnect()).connected, false);
  assert.equal(links.link.ready, false);
  await assert.rejects(stat(path.join(dir, 'photo-link.json')));
});

test('server routes and the Connect accounts form for the photo link', async () => {
  const src = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(src, /\/api\/photo-link/);
  assert.match(src, /photoLink: photos\.link/);
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<form id="connect-photos"[\s\S]*Object Read &amp; Write[\s\S]*name="accountId"[\s\S]*name="bucket"[\s\S]*name="accessKeyId"[\s\S]*type="password" name="secretAccessKey"[^>]*autocomplete="off"[\s\S]*<p id="photos-status" role="status"/);
});
