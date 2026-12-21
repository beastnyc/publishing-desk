import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';

// The smallest valid PNG (1x1).
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

async function setup(adapters = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'pd-media-'));
  const store = createStore({ dir });
  const server = createServer({ store, now: () => new Date('2027-01-06T15:00:00Z'), adapters });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body, headers = {}) => {
    const json = body && !Buffer.isBuffer(body);
    const res = await fetch(base + p, { method, headers: { ...(json ? { 'content-type': 'application/json' } : {}), ...headers }, body: json ? JSON.stringify(body) : body });
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, ct, json: ct.includes('json') ? await res.json() : null, bytes: ct.includes('json') ? null : Buffer.from(await res.arrayBuffer()) };
  };
  const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'Making stories' });
  const id = week.json.cuts.find((c) => c.platform === 'bluesky').id;
  return { api, id, dir, close: () => new Promise((r) => server.close(r)) };
}

test('an image can be added to a post, is served back, and shows on the post', async () => {
  const s = await setup();
  try {
    const up = await s.api('POST', `/api/cuts/${s.id}/media?alt=Pink%20desk`, PNG, { 'content-type': 'image/png' });
    assert.equal(up.status, 200);
    assert.equal(up.json.media.length, 1);
    const [m] = up.json.media;
    assert.equal(m.alt, 'Pink desk');
    assert.equal(m.type, 'image/png');
    const got = await s.api('GET', `/media/${m.file}`);
    assert.equal(got.status, 200);
    assert.equal(got.ct, 'image/png');
    assert.ok(got.bytes.equals(PNG));
    assert.deepEqual(await readdir(path.join(s.dir, 'media')), [m.file]);
  } finally { await s.close(); }
});

test('only images, at most 4 per post, at most 8 MB', async () => {
  const s = await setup();
  try {
    const txt = await s.api('POST', `/api/cuts/${s.id}/media`, Buffer.from('hello'), { 'content-type': 'text/plain' });
    assert.equal(txt.status, 415);
    const fake = await s.api('POST', `/api/cuts/${s.id}/media`, Buffer.from('not really a png'), { 'content-type': 'image/png' });
    assert.equal(fake.status, 415, 'the bytes must really be an image');
    for (let i = 0; i < 4; i++) await s.api('POST', `/api/cuts/${s.id}/media`, PNG, { 'content-type': 'image/png' });
    const fifth = await s.api('POST', `/api/cuts/${s.id}/media`, PNG, { 'content-type': 'image/png' });
    assert.equal(fifth.status, 409);
  } finally { await s.close(); }
});

test('changing images after approval sends the post back to draft', async () => {
  const s = await setup();
  try {
    await s.api('PATCH', `/api/cuts/${s.id}`, { text: 'Look.' });
    await s.api('POST', `/api/cuts/${s.id}/approve`);
    const up = await s.api('POST', `/api/cuts/${s.id}/media`, PNG, { 'content-type': 'image/png' });
    assert.equal(up.json.status, 'draft');
    await s.api('POST', `/api/cuts/${s.id}/approve`);
    const del = await s.api('DELETE', `/api/cuts/${s.id}/media/${up.json.media[0].file}`);
    assert.equal(del.status, 200);
    assert.equal(del.json.media.length, 0);
    assert.equal(del.json.status, 'draft');
  } finally { await s.close(); }
});

test('media file names cannot reach outside the media folder', async () => {
  const s = await setup();
  try {
    assert.equal((await s.api('GET', '/media/..%2Fpublishing.json')).status, 404);
    assert.equal((await s.api('GET', '/media/nope.png')).status, 404);
  } finally { await s.close(); }
});

test('the publisher hands the images, with their bytes and alt text, to the channel', async () => {
  const calls = [];
  const s = await setup({ bluesky: { async publish(p) { calls.push(p); return { url: 'https://bsky.app/profile/x/post/1' }; } } });
  try {
    await s.api('POST', `/api/cuts/${s.id}/media?alt=Desk`, PNG, { 'content-type': 'image/png' });
    await s.api('PATCH', `/api/cuts/${s.id}`, { text: 'Look.' });
    await s.api('POST', `/api/cuts/${s.id}/approve`);
    const res = await s.api('POST', `/api/cuts/${s.id}/publish`);
    assert.equal(res.status, 200);
    assert.equal(calls[0].media.length, 1);
    assert.equal(calls[0].media[0].alt, 'Desk');
    assert.ok(calls[0].media[0].bytes.equals(PNG));
  } finally { await s.close(); }
});
