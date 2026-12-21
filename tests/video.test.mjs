import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { sniff } from '../media.js';
import { blueskyAdapter } from '../publishers/bluesky.js';

// A tiny MP4 header (ftyp box) followed by filler, enough to be recognised as a video.
const ftyp = (brand) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp' + brand, 'latin1'), Buffer.from([0, 0, 2, 0]), Buffer.from(brand + 'iso2', 'latin1')]);
const MP4 = Buffer.concat([ftyp('isom'), Buffer.alloc(2000, 7)]);
const MOV = Buffer.concat([ftyp('qt  '), Buffer.alloc(100, 1)]);
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

async function setup(platform = 'tiktok') {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-video-'));
  const store = createStore({ dir });
  const server = createServer({ store, now: () => new Date('2027-01-06T15:00:00Z'), adapters: {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body, headers = {}) => {
    const json = body && !Buffer.isBuffer(body);
    const res = await fetch(base + p, { method, headers: { ...(json ? { 'content-type': 'application/json' } : {}), ...headers }, body: json ? JSON.stringify(body) : body });
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, ct, headers: res.headers, json: ct.includes('json') ? await res.json() : null, bytes: ct.includes('json') ? null : Buffer.from(await res.arrayBuffer()) };
  };
  const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'Making stories' });
  const id = week.json.cuts.find((c) => c.platform === platform).id;
  return { api, id, close: () => new Promise((r) => server.close(r)) };
}

test('MP4 and MOV files are recognised by their bytes', () => {
  assert.equal(sniff(MP4), 'video/mp4');
  assert.equal(sniff(MOV), 'video/quicktime');
  assert.equal(sniff(Buffer.from('ftyp but not at the right place')), null);
});

test('a video can be added to a post and is served back', async () => {
  const s = await setup();
  try {
    const up = await s.api('POST', `/api/cuts/${s.id}/media?alt=Desk%20tour`, MP4, { 'content-type': 'video/mp4' });
    assert.equal(up.status, 200, JSON.stringify(up.json));
    const [m] = up.json.media;
    assert.equal(m.type, 'video/mp4');
    assert.match(m.file, /\.mp4$/);
    const got = await s.api('GET', `/media/${m.file}`);
    assert.equal(got.status, 200);
    assert.equal(got.ct, 'video/mp4');
    assert.equal(got.headers.get('accept-ranges'), 'bytes');
    assert.ok(got.bytes.equals(MP4));
  } finally { await s.close(); }
});

test('videos can be played in Safari: byte ranges are served', async () => {
  const s = await setup();
  try {
    const up = await s.api('POST', `/api/cuts/${s.id}/media`, MP4, { 'content-type': 'video/mp4' });
    const file = up.json.media[0].file;
    const part = await s.api('GET', `/media/${file}`, null, { range: 'bytes=0-1' });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 0-1/${MP4.length}`);
    assert.ok(part.bytes.equals(MP4.subarray(0, 2)));
    const tail = await s.api('GET', `/media/${file}`, null, { range: 'bytes=100-' });
    assert.equal(tail.status, 206);
    assert.ok(tail.bytes.equals(MP4.subarray(100)));
    const bad = await s.api('GET', `/media/${file}`, null, { range: `bytes=${MP4.length + 5}-` });
    assert.equal(bad.status, 416);
  } finally { await s.close(); }
});

test('a post has either images or one video, not both', async () => {
  const s = await setup();
  try {
    await s.api('POST', `/api/cuts/${s.id}/media`, MP4, { 'content-type': 'video/mp4' });
    const second = await s.api('POST', `/api/cuts/${s.id}/media`, MOV, { 'content-type': 'video/quicktime' });
    assert.equal(second.status, 409);
    assert.match(second.json.error, /one video/);
    const img = await s.api('POST', `/api/cuts/${s.id}/media`, PNG, { 'content-type': 'image/png' });
    assert.equal(img.status, 409);
  } finally { await s.close(); }
  const t = await setup();
  try {
    await t.api('POST', `/api/cuts/${t.id}/media`, PNG, { 'content-type': 'image/png' });
    const vid = await t.api('POST', `/api/cuts/${t.id}/media`, MP4, { 'content-type': 'video/mp4' });
    assert.equal(vid.status, 409);
  } finally { await t.close(); }
});

test('images over 8 MB are still refused, videos may be bigger', async () => {
  const s = await setup();
  try {
    const bigImg = Buffer.concat([PNG, Buffer.alloc(9 * 1024 * 1024)]);
    const r1 = await s.api('POST', `/api/cuts/${s.id}/media`, bigImg, { 'content-type': 'image/png' });
    assert.equal(r1.status, 413);
    assert.match(r1.json.error, /8 MB/);
    const bigVid = Buffer.concat([MP4, Buffer.alloc(9 * 1024 * 1024)]);
    const r2 = await s.api('POST', `/api/cuts/${s.id}/media`, bigVid, { 'content-type': 'video/mp4' });
    assert.equal(r2.status, 200);
  } finally { await s.close(); }
});

test('Bluesky says plainly it cannot post video yet, before signing in', async () => {
  const calls = [];
  const bsky = blueskyAdapter({ handle: 'a.bsky.social', appPassword: 'x', fetchImpl: async (u) => { calls.push(u); throw new Error('should not be called'); } });
  await assert.rejects(bsky.publish({ text: 'hi', key: 'k', media: [{ file: 'a.mp4', type: 'video/mp4', bytes: MP4 }] }), /video/i);
  assert.equal(calls.length, 0);
});

test('the post screen takes a video and plays it; previews show it', async () => {
  const { readFile } = await import('node:fs/promises');
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /accept: [^\n]*video\/mp4,video\/quicktime/, 'file picker accepts MP4 and MOV');
  assert.match(app, /el\('video', \{ src: `\/media\/\$\{m\.file\}`, controls: true/, 'a video plays on the post screen');
  assert.match(app, /pv-media video has-video/, 'the TikTok preview shows the video frame');
});
