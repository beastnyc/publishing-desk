import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { fingerprint } from '../cuts.js';
import { composerChecks } from '../public/route.js';

const NOW = new Date('2027-01-06T15:00:00Z'); // Wed 10:00 New York

async function withApp(fn) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-new-')) });
  const server = createServer({ store, now: () => NOW, adapters: {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try { await fn(api, store); } finally { await new Promise((r) => server.close(r)); }
}

test('a new post written once becomes one draft per channel picked', async () => {
  await withApp(async (api, store) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    const res = await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'Hello', channels: ['threads', 'bluesky'], action: 'draft' });
    assert.equal(res.status, 201);
    assert.deepEqual(res.json.map((c) => [c.platform, c.text, c.status]), [['threads', 'Hello', 'draft'], ['bluesky', 'Hello', 'draft']]);
    const data = await store.load();
    // The week's own Threads card is still there; this is an extra post.
    assert.equal(data.cuts.filter((c) => c.weekOf === '2027-01-04' && c.platform === 'threads').length, 2);
  });
});

test('Approve in the window approves exactly the text written', async () => {
  await withApp(async (api) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    const res = await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'Yes to this', channels: ['threads'], action: 'approve' });
    assert.equal(res.json[0].status, 'approved');
    assert.equal(res.json[0].approvedFingerprint, fingerprint('Yes to this'));
  });
});

test('Add to queue approves and drops each post in its channel\'s next open time', async () => {
  await withApp(async (api) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    await api('PUT', '/api/posting-times/threads', { wed: ['18:30'] });
    await api('PUT', '/api/posting-times/bluesky', { fri: ['12:00'] });
    const res = await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'Queued', channels: ['threads', 'bluesky'], action: 'queue' });
    assert.equal(res.status, 201);
    assert.deepEqual(res.json.map((c) => [c.platform, c.status, c.scheduledAt]), [
      ['threads', 'approved', '2027-01-06T23:30:00.000Z'],
      ['bluesky', 'approved', '2027-01-08T17:00:00.000Z'],
    ]);
  });
});

test('if one channel has no posting times, nothing is saved', async () => {
  await withApp(async (api, store) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    await api('PUT', '/api/posting-times/threads', { wed: ['18:30'] });
    const before = (await store.load()).cuts.length;
    const res = await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'Queued', channels: ['threads', 'tiktok'], action: 'queue' });
    assert.equal(res.status, 409);
    assert.match(res.json.error, /TikTok/);
    assert.equal((await store.load()).cuts.length, before);
  });
});

test('bad requests are refused', async () => {
  await withApp(async (api) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    assert.equal((await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'x', channels: [], action: 'draft' })).status, 400);
    assert.equal((await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'x', channels: ['myspace'], action: 'draft' })).status, 404);
    assert.equal((await api('POST', '/api/posts', { weekOf: '2027-01-04', text: ' ', channels: ['threads'], action: 'approve' })).status, 409);
    assert.equal((await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'x', channels: ['threads'], action: 'publish' })).status, 400);
    assert.equal((await api('POST', '/api/posts', { weekOf: '2027-01-11', text: 'x', channels: ['threads'], action: 'draft' })).status, 404);
  });
});

test('the window warns per channel when the text is too long', () => {
  const long = 'a'.repeat(301);
  assert.deepEqual(composerChecks(long, ['threads', 'bluesky', 'substack']), [
    { channel: 'threads', count: 301, limit: 500, over: false },
    { channel: 'bluesky', count: 301, limit: 300, over: true },
    { channel: 'substack', count: 301, limit: null, over: false },
  ]);
});

test('New post opens a window with channels, text, previews and the three actions', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<dialog id="composer"/);
  for (const id of ['composer-channels', 'composer-text', 'composer-previews']) assert.match(html, new RegExp(`id="${id}"`));
  for (const action of ['draft', 'approve', 'queue']) assert.match(html, new RegExp(`data-action="${action}"`));
});
