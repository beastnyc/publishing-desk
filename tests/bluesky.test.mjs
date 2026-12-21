import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { blueskyAdapter, linkFacets, tid } from '../publishers/bluesky.js';

async function fakeBluesky({ existing = false } = {}) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    seen.push({ url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/xrpc/com.atproto.server.createSession') {
      const b = JSON.parse(raw);
      if (b.password !== 'app-pass') { res.statusCode = 401; return res.end(JSON.stringify({ error: 'AuthenticationRequired', message: 'Invalid identifier or password' })); }
      return res.end(JSON.stringify({ accessJwt: 'jwt1', did: 'did:plc:abc', handle: 'biancaeast.com' }));
    }
    if (req.url.startsWith('/xrpc/com.atproto.repo.getRecord')) {
      if (existing) return res.end(JSON.stringify({ uri: 'at://did:plc:abc/app.bsky.feed.post/KEY' }));
      res.statusCode = 400; return res.end(JSON.stringify({ error: 'RecordNotFound' }));
    }
    if (req.url === '/xrpc/com.atproto.repo.createRecord') {
      const b = JSON.parse(raw);
      return res.end(JSON.stringify({ uri: `at://${b.repo}/${b.collection}/${b.rkey}`, cid: 'bafy' }));
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise((r) => server.close(r)) };
}

const NOW = () => new Date('2027-01-06T16:00:00Z');

test('posts with an app password, using the publish key as the record key', async () => {
  const bsky = await fakeBluesky();
  try {
    const a = blueskyAdapter({ service: bsky.url, handle: 'biancaeast.com', appPassword: 'app-pass', now: NOW });
    const { url } = await a.publish({ text: 'Own your address: https://biancaeast.com', key: '3lfaaaaaaaaaa' });
    assert.equal(url, 'https://bsky.app/profile/biancaeast.com/post/3lfaaaaaaaaaa');
    const create = bsky.seen.find((s) => s.url === '/xrpc/com.atproto.repo.createRecord');
    assert.equal(create.auth, 'Bearer jwt1');
    assert.equal(create.body.repo, 'did:plc:abc');
    assert.equal(create.body.rkey, '3lfaaaaaaaaaa');
    assert.equal(create.body.record.$type, 'app.bsky.feed.post');
    assert.equal(create.body.record.createdAt, '2027-01-06T16:00:00.000Z');
    assert.equal(create.body.record.facets[0].features[0].uri, 'https://biancaeast.com');
  } finally { await bsky.close(); }
});

test('if the post already exists from an earlier try, it is not made again', async () => {
  const bsky = await fakeBluesky({ existing: true });
  try {
    const a = blueskyAdapter({ service: bsky.url, handle: 'biancaeast.com', appPassword: 'app-pass', now: NOW });
    const { url } = await a.publish({ text: 'Hi', key: 'KEY' });
    assert.equal(url, 'https://bsky.app/profile/biancaeast.com/post/KEY');
    assert.equal(bsky.seen.filter((s) => s.url === '/xrpc/com.atproto.repo.createRecord').length, 0);
  } finally { await bsky.close(); }
});

test('a wrong app password gives a clear error', async () => {
  const bsky = await fakeBluesky();
  try {
    const a = blueskyAdapter({ service: bsky.url, handle: 'biancaeast.com', appPassword: 'nope', now: NOW });
    await assert.rejects(a.publish({ text: 'Hi', key: 'K' }), /Bluesky sign-in failed: Invalid identifier or password/);
  } finally { await bsky.close(); }
});

test('over 300 characters is refused before anything is sent', async () => {
  const bsky = await fakeBluesky();
  try {
    const a = blueskyAdapter({ service: bsky.url, handle: 'biancaeast.com', appPassword: 'app-pass', now: NOW });
    await assert.rejects(a.publish({ text: 'x'.repeat(301), key: 'K' }), /301 characters; Bluesky allows 300/);
    assert.equal(bsky.seen.length, 0);
  } finally { await bsky.close(); }
});

test('link facets use byte positions, so emoji before a link still line up', () => {
  const text = '🌷 read https://biancaeast.com/notes now';
  const [f] = linkFacets(text);
  const bytes = new TextEncoder().encode(text);
  assert.equal(new TextDecoder().decode(bytes.slice(f.index.byteStart, f.index.byteEnd)), 'https://biancaeast.com/notes');
});

test('record keys are 13-character sortable ids', () => {
  const a = tid(new Date('2027-01-06T16:00:00Z'));
  const b = tid(new Date('2027-01-06T16:00:01Z'));
  assert.match(a, /^[234567a-z]{13}$/);
  assert.ok(a < b);
});

test('images are uploaded as blobs and attached with their alt text', async () => {
  const blobs = [];
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    res.setHeader('content-type', 'application/json');
    if (req.url.endsWith('createSession')) return res.end(JSON.stringify({ accessJwt: 'j', did: 'did:plc:abc', handle: 'biancaeast.com' }));
    if (req.url.includes('getRecord')) { res.statusCode = 400; return res.end('{"error":"RecordNotFound"}'); }
    if (req.url.endsWith('uploadBlob')) { blobs.push({ type: req.headers['content-type'], size: raw.length }); return res.end(JSON.stringify({ blob: { $type: 'blob', ref: { $link: 'bafkimg' }, mimeType: req.headers['content-type'], size: raw.length } })); }
    if (req.url.endsWith('createRecord')) { blobs.record = JSON.parse(raw).record; return res.end('{"uri":"at://x"}'); }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const a = blueskyAdapter({ service: `http://127.0.0.1:${server.address().port}`, handle: 'biancaeast.com', appPassword: 'p', now: NOW });
    await a.publish({ text: 'Look.', key: 'K', media: [{ type: 'image/png', alt: 'Desk', bytes: Buffer.from([1, 2, 3]) }] });
    assert.deepEqual(blobs[0], { type: 'image/png', size: 3 });
    assert.equal(blobs.record.embed.$type, 'app.bsky.embed.images');
    assert.equal(blobs.record.embed.images[0].alt, 'Desk');
    assert.equal(blobs.record.embed.images[0].image.ref.$link, 'bafkimg');
  } finally { await new Promise((r) => server.close(r)); }
});
