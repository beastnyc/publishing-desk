import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';

const KEY = 'test-key-123';

async function withApp(fn, { ideasKey = KEY, clock } = {}) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-ideas-')) });
  let t = new Date('2027-01-06T12:00:00Z');
  const now = clock ?? (() => t);
  const server = createServer({ store, now, ideasKey });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body, { key } = {}) => {
    const headers = {};
    if (body) headers['content-type'] = 'application/json';
    if (key) headers.authorization = `Bearer ${key}`;
    const res = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const setNow = (iso) => { t = new Date(iso); };
  try { await fn(api, store, setNow); } finally { await new Promise((r) => server.close(r)); }
}

const idea = (over = {}) => ({
  kind: 'post',
  text: 'Carousel: five tabs I keep open, and the hyperfixation behind each',
  imageIdea: 'Overhead photo of the desk with sticky notes, pink filter',
  pillar: 'Building in the open',
  destination: 'instagram',
  source: { label: 'Writing Home: Tabs note', url: 'https://example.com/note', private: true },
  ...over,
});

test('adding an idea needs the key', async () => {
  await withApp(async (api) => {
    assert.equal((await api('POST', '/api/ideas', idea())).status, 401);
    assert.equal((await api('POST', '/api/ideas', idea(), { key: 'wrong' })).status, 401);
    const res = await api('POST', '/api/ideas', idea(), { key: KEY });
    assert.equal(res.status, 201);
    assert.equal(res.json.status, 'new');
    assert.equal(res.json.source.private, true);
    assert.equal(res.json.createdAt, '2027-01-06T12:00:00.000Z');
  });
});

test('with no key configured, nobody can add ideas', async () => {
  await withApp(async (api) => {
    const res = await api('POST', '/api/ideas', idea(), { key: 'anything' });
    assert.equal(res.status, 503);
  }, { ideasKey: '' });
});

test('ideas are checked: kind, text, pillar, destination, link', async () => {
  await withApp(async (api) => {
    const bad = [
      { kind: 'tweet' },
      { text: '  ' },
      { text: 'x'.repeat(1001) },
      { pillar: 'Cooking' },
      { destination: 'myspace' },
      { source: { label: 'x', url: 'javascript:alert(1)' } },
    ];
    for (const over of bad) {
      assert.equal((await api('POST', '/api/ideas', idea(over), { key: KEY })).status, 400, JSON.stringify(over));
    }
  });
});

test('the same source is not added twice', async () => {
  await withApp(async (api) => {
    assert.equal((await api('POST', '/api/ideas', idea({ dedupeKey: 'wh:note:42' }), { key: KEY })).status, 201);
    assert.equal((await api('POST', '/api/ideas', idea({ dedupeKey: 'wh:note:42' }), { key: KEY })).status, 409);
  });
});

test('at most 5 ideas from your material and 3 trending per day', async () => {
  await withApp(async (api, store, setNow) => {
    for (let i = 0; i < 5; i++) assert.equal((await api('POST', '/api/ideas', idea(), { key: KEY })).status, 201);
    assert.equal((await api('POST', '/api/ideas', idea({ kind: 'image' }), { key: KEY })).status, 429);
    for (let i = 0; i < 3; i++) {
      assert.equal((await api('POST', '/api/ideas', idea({ kind: 'trending' }), { key: KEY })).status, 201);
    }
    assert.equal((await api('POST', '/api/ideas', idea({ kind: 'trending' }), { key: KEY })).status, 429);
    setNow('2027-01-07T12:00:00Z');
    assert.equal((await api('POST', '/api/ideas', idea(), { key: KEY })).status, 201);
  });
});

test('ideas list newest first and filter by status', async () => {
  await withApp(async (api, store, setNow) => {
    const a = await api('POST', '/api/ideas', idea({ text: 'first' }), { key: KEY });
    setNow('2027-01-06T13:00:00Z');
    await api('POST', '/api/ideas', idea({ text: 'second' }), { key: KEY });
    const all = await api('GET', '/api/ideas');
    assert.deepEqual(all.json.map((i) => i.text), ['second', 'first']);
    await api('PATCH', `/api/ideas/${a.json.id}`, { status: 'dismissed' });
    const fresh = await api('GET', '/api/ideas?status=new');
    assert.deepEqual(fresh.json.map((i) => i.text), ['second']);
  });
});

test('keep and dismiss change status; anything else is refused', async () => {
  await withApp(async (api) => {
    const { json } = await api('POST', '/api/ideas', idea(), { key: KEY });
    assert.equal((await api('PATCH', `/api/ideas/${json.id}`, { status: 'kept' })).json.status, 'kept');
    assert.equal((await api('PATCH', `/api/ideas/${json.id}`, { status: 'used' })).status, 400);
    assert.equal((await api('PATCH', '/api/ideas/nope', { status: 'kept' })).status, 404);
  });
});

test('using an idea ties it to a planned week', async () => {
  await withApp(async (api) => {
    const { json } = await api('POST', '/api/ideas', idea(), { key: KEY });
    assert.equal((await api('POST', `/api/ideas/${json.id}/use`, { weekOf: '2027-01-04' })).status, 404);
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'Building in the open' });
    const used = await api('POST', `/api/ideas/${json.id}/use`, { weekOf: '2027-01-04' });
    assert.equal(used.status, 200);
    assert.equal(used.json.status, 'used');
    assert.equal(used.json.usedInWeek, '2027-01-04');
    const board = await api('GET', '/api/weeks/2027-01-04');
    assert.deepEqual(board.json.ideas.map((i) => i.id), [json.id]);
  });
});
