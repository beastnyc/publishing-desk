import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { threadsAdapter } from '../publishers/threads.js';
import { adaptersFromEnv } from '../publishers/index.js';

async function fakeThreads({ recent = [], failPublish = false } = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    seen.push({ method: req.method, path: u.pathname, q: Object.fromEntries(u.searchParams) });
    res.setHeader('content-type', 'application/json');
    if (u.searchParams.get('access_token') !== 'TOKEN') { res.statusCode = 401; return res.end(JSON.stringify({ error: { message: 'Invalid OAuth access token' } })); }
    if (req.method === 'GET' && u.pathname === '/v1.0/me/threads') return res.end(JSON.stringify({ data: recent }));
    if (req.method === 'POST' && u.pathname === '/v1.0/me/threads') return res.end(JSON.stringify({ id: 'C1' }));
    if (req.method === 'POST' && u.pathname === '/v1.0/me/threads_publish') {
      if (failPublish) { res.statusCode = 400; return res.end(JSON.stringify({ error: { message: 'Media not ready' } })); }
      return res.end(JSON.stringify({ id: 'P1' }));
    }
    if (req.method === 'GET' && u.pathname === '/v1.0/P1') return res.end(JSON.stringify({ id: 'P1', permalink: 'https://www.threads.com/@biancaeast_/post/ABC' }));
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}/v1.0`, seen, close: () => new Promise((r) => server.close(r)) };
}

test('a text post is made as a container, then published, and its permalink saved', async () => {
  const t = await fakeThreads();
  try {
    const a = threadsAdapter({ base: t.base, token: 'TOKEN' });
    const { url } = await a.publish({ text: 'Starting over is the method.', key: 'k' });
    assert.equal(url, 'https://www.threads.com/@biancaeast_/post/ABC');
    const create = t.seen.find((s) => s.method === 'POST' && s.path.endsWith('/threads'));
    assert.equal(create.q.media_type, 'TEXT');
    assert.equal(create.q.text, 'Starting over is the method.');
    assert.equal(t.seen.find((s) => s.path.endsWith('/threads_publish')).q.creation_id, 'C1');
  } finally { await t.close(); }
});

test('if the same text is already among the latest posts, it is not posted twice', async () => {
  const t = await fakeThreads({ recent: [{ id: 'P0', text: 'Starting over is the method.', permalink: 'https://www.threads.com/@biancaeast_/post/OLD' }] });
  try {
    const a = threadsAdapter({ base: t.base, token: 'TOKEN' });
    const { url } = await a.publish({ text: 'Starting over is the method.', key: 'k' });
    assert.equal(url, 'https://www.threads.com/@biancaeast_/post/OLD');
    assert.equal(t.seen.filter((s) => s.method === 'POST').length, 0);
  } finally { await t.close(); }
});

test('over 500 characters is refused before anything is sent', async () => {
  const t = await fakeThreads();
  try {
    const a = threadsAdapter({ base: t.base, token: 'TOKEN' });
    await assert.rejects(a.publish({ text: 'x'.repeat(501), key: 'k' }), /501 characters; Threads allows 500/);
    assert.equal(t.seen.length, 0);
  } finally { await t.close(); }
});

test('Meta errors come back in plain words', async () => {
  const bad = await fakeThreads();
  try {
    await assert.rejects(threadsAdapter({ base: bad.base, token: 'WRONG' }).publish({ text: 'hi', key: 'k' }), /Threads: Invalid OAuth access token/);
  } finally { await bad.close(); }
  const t = await fakeThreads({ failPublish: true });
  try {
    await assert.rejects(threadsAdapter({ base: t.base, token: 'TOKEN' }).publish({ text: 'hi', key: 'k' }), /Threads: Media not ready/);
  } finally { await t.close(); }
});

test('Threads turns on only when its token is set on the Mini', () => {
  assert.deepEqual(Object.keys(adaptersFromEnv({})), []);
  assert.deepEqual(Object.keys(adaptersFromEnv({ THREADS_PUBLISH_TOKEN: 't' })), ['threads']);
});

test('posts with images are refused clearly until image hosting is set up', async () => {
  const t = await fakeThreads();
  try {
    await assert.rejects(threadsAdapter({ base: t.base, token: 'TOKEN' }).publish({ text: 'hi', key: 'k', media: [{ type: 'image/png' }] }), /Threads can only post images from a public web address/);
    assert.equal(t.seen.length, 0);
  } finally { await t.close(); }
});
