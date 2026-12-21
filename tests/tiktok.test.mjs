import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { tiktokAdapter, chunkPlan } from '../publishers/tiktok.js';
import { adaptersFromEnv } from '../publishers/index.js';
import { createServer } from '../server.js';
import { createStore } from '../store.js';

const VIDEO = { file: 'a.mp4', type: 'video/mp4', bytes: Buffer.alloc(1000, 3) };

// A fake TikTok: token refresh, inbox upload init, chunk upload.
function fakeTikTok({ rotate = 'refresh-2', initError = null, refreshError = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push({ url: u.href, path: u.pathname, method: opts.method, headers: opts.headers ?? {}, body: opts.body });
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/v2/oauth/token/') {
      if (refreshError) return json(400, { error: refreshError, error_description: 'Refresh token is invalid or expired.' });
      return json(200, { access_token: 'access-1', expires_in: 86400, refresh_token: rotate, refresh_expires_in: 31536000, token_type: 'Bearer', open_id: 'me' });
    }
    if (u.pathname === '/v2/post/publish/inbox/video/init/') {
      if (initError) return json(403, { data: {}, error: { code: initError, message: 'Too many pending shares', log_id: 'x' } });
      return json(200, { data: { publish_id: 'v_inbox_1', upload_url: 'https://upload.example.test/video/?upload_id=1' }, error: { code: 'ok', message: '', log_id: 'y' } });
    }
    if (u.host === 'upload.example.test') return new Response(null, { status: 201 });
    return json(404, {});
  };
  return { calls, fetchImpl };
}

const adapter = async (fake, extra = {}) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-tt-'));
  const tokenFile = path.join(dir, 'tiktok-token.json');
  return { tokenFile, tt: tiktokAdapter({ clientKey: 'ck', clientSecret: 'cs', refreshToken: 'refresh-1', tokenFile, fetchImpl: fake.fetchImpl, ...extra }) };
};

test('chunk plan follows TikTok’s rules: small files in one piece, big ones in 10 MB chunks', () => {
  assert.deepEqual(chunkPlan(1000), { chunkSize: 1000, count: 1 });
  assert.deepEqual(chunkPlan(64 * 1024 * 1024), { chunkSize: 64 * 1024 * 1024, count: 1 });
  const big = 70 * 1024 * 1024 + 123;
  assert.deepEqual(chunkPlan(big), { chunkSize: 10 * 1024 * 1024, count: 7 }, 'the trailing bytes join the last chunk');
});

test('a video goes to your TikTok drafts: signs in, starts an upload, sends the bytes', async () => {
  const fake = fakeTikTok();
  const { tt } = await adapter(fake);
  const result = await tt.publish({ text: 'Caption', key: 'k', media: [VIDEO] });
  assert.deepEqual(result, { draft: true, publishId: 'v_inbox_1' });
  const [refresh, init, put] = fake.calls;
  assert.equal(refresh.path, '/v2/oauth/token/');
  assert.match(String(refresh.body), /grant_type=refresh_token/);
  assert.match(String(refresh.body), /refresh_token=refresh-1/);
  assert.equal(init.headers.authorization, 'Bearer access-1');
  assert.deepEqual(JSON.parse(init.body), { source_info: { source: 'FILE_UPLOAD', video_size: 1000, chunk_size: 1000, total_chunk_count: 1 } });
  assert.equal(put.method, 'PUT');
  assert.equal(put.headers['content-range'], 'bytes 0-999/1000');
  assert.equal(put.headers['content-type'], 'video/mp4');
  assert.equal(put.body.length, 1000);
});

test('a big video is sent in order, in chunks, the last one taking the remainder', async () => {
  const fake = fakeTikTok();
  const { tt } = await adapter(fake);
  const size = 70 * 1024 * 1024 + 5;
  await tt.publish({ text: '', key: 'k', media: [{ ...VIDEO, bytes: Buffer.alloc(size) }] });
  const puts = fake.calls.filter((c) => c.method === 'PUT');
  const MB10 = 10 * 1024 * 1024;
  assert.equal(puts.length, 7);
  assert.equal(puts[0].headers['content-range'], `bytes 0-${MB10 - 1}/${size}`);
  assert.equal(puts[1].headers['content-range'], `bytes ${MB10}-${2 * MB10 - 1}/${size}`);
  assert.equal(puts[6].headers['content-range'], `bytes ${6 * MB10}-${size - 1}/${size}`, 'last chunk takes the remainder');
  assert.equal(puts[6].body.length, size - 6 * MB10);
  assert.equal(JSON.parse(fake.calls[1].body).source_info.total_chunk_count, 7);
});

test('when TikTok hands back a new refresh token, it is kept on the Mini and used next time', async () => {
  const fake = fakeTikTok({ rotate: 'refresh-2' });
  const { tt, tokenFile } = await adapter(fake);
  await tt.publish({ text: '', key: 'k', media: [VIDEO] });
  assert.deepEqual(JSON.parse(await readFile(tokenFile, 'utf8')), { refreshToken: 'refresh-2' });
  assert.equal((await stat(tokenFile)).mode & 0o777, 0o600, 'only you can read it');
  await tt.publish({ text: '', key: 'k2', media: [VIDEO] });
  const refreshes = fake.calls.filter((c) => c.path === '/v2/oauth/token/');
  assert.match(String(refreshes[1].body), /refresh_token=refresh-2/);
});

test('TikTok needs exactly one video; it says so before signing in', async () => {
  const fake = fakeTikTok();
  const { tt } = await adapter(fake);
  await assert.rejects(tt.publish({ text: 'x', key: 'k', media: [] }), /TikTok needs a video/);
  await assert.rejects(tt.publish({ text: 'x', key: 'k', media: [{ file: 'a.png', type: 'image/png', bytes: Buffer.alloc(4) }] }), /TikTok needs a video/);
  assert.equal(fake.calls.length, 0);
});

test('TikTok errors come back in plain words', async () => {
  const a = await adapter(fakeTikTok({ refreshError: 'invalid_grant' }));
  await assert.rejects(a.tt.publish({ text: '', key: 'k', media: [VIDEO] }), /TikTok sign-in has expired/);
  const b = await adapter(fakeTikTok({ initError: 'spam_risk_too_many_pending_share' }));
  await assert.rejects(b.tt.publish({ text: '', key: 'k', media: [VIDEO] }), /TikTok refused the upload: Too many pending shares/);
});

test('TikTok turns on only when its three settings are on the Mini', () => {
  assert.equal(adaptersFromEnv({}).tiktok, undefined);
  assert.equal(adaptersFromEnv({ TIKTOK_CLIENT_KEY: 'a', TIKTOK_CLIENT_SECRET: 'b' }).tiktok, undefined);
  assert.ok(adaptersFromEnv({ TIKTOK_CLIENT_KEY: 'a', TIKTOK_CLIENT_SECRET: 'b', TIKTOK_REFRESH_TOKEN: 'c' }, { dataDir: tmpdir() }).tiktok);
});

test('sent to drafts is not posted: it stays Approved, off the schedule, marked as sent', async () => {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-tt-pub-')) });
  const clock = { now: new Date('2027-01-06T15:00:00Z') };
  const sent = [];
  const tiktok = { async publish(args) { sent.push(args); return { draft: true, publishId: 'v_inbox_1' }; } };
  const server = createServer({ store, now: () => clock.now, adapters: { tiktok } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try {
    const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'Making stories' });
    const id = week.json.cuts.find((c) => c.platform === 'tiktok').id;
    await api('PATCH', `/api/cuts/${id}`, { text: 'Desk tour' });
    await api('POST', `/api/cuts/${id}/approve`);
    await api('POST', `/api/cuts/${id}/schedule`, { at: '2027-01-06T16:00:00.000Z' });
    clock.now = new Date('2027-01-06T16:00:10Z');
    const report = await server.publisher.publishDue();
    assert.deepEqual(report.drafted, [id]);
    const c = (await store.load()).cuts.find((x) => x.id === id);
    assert.equal(c.status, 'approved');
    assert.equal(c.scheduledAt, null);
    assert.equal(c.sentToDraftsAt, '2027-01-06T16:00:10.000Z');
    assert.equal(c.publishError, null);
    // It is not sent again on the next run.
    await server.publisher.publishDue();
    assert.equal(sent.length, 1);
    // Publish now sends it again, on purpose, and answers 200.
    const again = await api('POST', `/api/cuts/${id}/publish`);
    assert.equal(again.status, 200);
    assert.equal(again.json.status, 'approved');
    assert.equal(sent.length, 2);
    // You finish it in TikTok and paste the link as usual.
    const done = await api('POST', `/api/cuts/${id}/posted`, { url: 'https://www.tiktok.com/@biancaeast_/video/1' });
    assert.equal(done.json.status, 'posted');
  } finally { await new Promise((r) => server.close(r)); }
});

test('the post screen says "Send to TikTok drafts" and explains the last step', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /Send to TikTok drafts/);
  assert.match(app, /sentToDraftsAt/);
});

void writeFile;
