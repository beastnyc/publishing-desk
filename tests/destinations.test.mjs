import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { PLATFORMS } from '../weeks.js';

async function withApp(fn) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-dest-')) });
  const server = createServer({ store, now: () => new Date('2027-01-06T15:00:00Z') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try { await fn(api, store); } finally { await new Promise((r) => server.close(r)); }
}

const SITES = ['myhyperfix', 'polyversatility-studies', 'manyfold', 'matcha-goblin', 'cherry-sauce', 'east-autism-foundation'];

test('starts with the six platforms every week and the six sites on request', async () => {
  await withApp(async (api) => {
    const res = await api('GET', '/api/destinations');
    assert.equal(res.status, 200);
    const weekly = res.json.filter((d) => d.weekly).map((d) => d.id);
    const onRequest = res.json.filter((d) => !d.weekly).map((d) => d.id);
    assert.deepEqual(weekly, PLATFORMS);
    assert.deepEqual(onRequest, SITES);
    assert.equal(res.json.find((d) => d.id === 'myhyperfix').name, 'My Hyperfix');
  });
});

test('a new week still gets only the weekly platforms', async () => {
  await withApp(async (api) => {
    const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    assert.deepEqual(week.json.cuts.map((c) => c.platform), PLATFORMS);
  });
});

test('adding a site card to a week', async () => {
  await withApp(async (api) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    const res = await api('POST', '/api/weeks/2027-01-04/cuts', { destination: 'manyfold' });
    assert.equal(res.status, 201);
    assert.equal(res.json.platform, 'manyfold');
    assert.equal(res.json.status, 'draft');
    const board = await api('GET', '/api/weeks/2027-01-04');
    assert.equal(board.json.cuts.at(-1).platform, 'manyfold');
    assert.equal((await api('POST', '/api/weeks/2027-01-04/cuts', { destination: 'manyfold' })).status, 409);
    assert.equal((await api('POST', '/api/weeks/2027-01-04/cuts', { destination: 'nope' })).status, 400);
    assert.equal((await api('POST', '/api/weeks/2027-01-11/cuts', { destination: 'manyfold' })).status, 404);
  });
});

test('adding a new site', async () => {
  await withApp(async (api) => {
    const res = await api('POST', '/api/destinations', { name: 'Black Ramen Studio', url: 'https://example.com/brs' });
    assert.equal(res.status, 201);
    assert.equal(res.json.id, 'black-ramen-studio');
    assert.equal(res.json.weekly, false);
    assert.equal(res.json.active, true);
    assert.equal((await api('POST', '/api/destinations', { name: 'Black Ramen Studio' })).status, 409);
    assert.equal((await api('POST', '/api/destinations', { name: '   ' })).status, 400);
    assert.equal((await api('POST', '/api/destinations', { name: 'Bad', url: 'javascript:alert(1)' })).status, 400);
  });
});

test('editing a site saves its link and format note', async () => {
  await withApp(async (api) => {
    const res = await api('PATCH', '/api/destinations/cherry-sauce', { url: 'https://example.com/cherry', format: 'Product drop post' });
    assert.equal(res.status, 200);
    assert.equal(res.json.url, 'https://example.com/cherry');
    assert.equal(res.json.format, 'Product drop post');
    assert.equal((await api('PATCH', '/api/destinations/cherry-sauce', { url: 'http://insecure.example' })).status, 400);
  });
});

test('removing a site hides it from new weeks but keeps its past cards', async () => {
  await withApp(async (api) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    await api('POST', '/api/weeks/2027-01-04/cuts', { destination: 'matcha-goblin' });
    const removed = await api('PATCH', '/api/destinations/matcha-goblin', { active: false });
    assert.equal(removed.json.active, false);
    const board = await api('GET', '/api/weeks/2027-01-04');
    assert.ok(board.json.cuts.some((c) => c.platform === 'matcha-goblin'));
    await api('POST', '/api/weeks', { weekOf: '2027-01-11', pillar: 'x' });
    assert.equal((await api('POST', '/api/weeks/2027-01-11/cuts', { destination: 'matcha-goblin' })).status, 400);
  });
});

test('turning off a weekly platform leaves it out of new weeks', async () => {
  await withApp(async (api) => {
    await api('PATCH', '/api/destinations/github', { active: false });
    const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    assert.deepEqual(week.json.cuts.map((c) => c.platform), PLATFORMS.filter((p) => p !== 'github'));
  });
});
