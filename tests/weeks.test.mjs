import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { mondayOf, PLATFORMS } from '../weeks.js';

async function withServer(fn, { now = () => new Date('2027-01-06T15:00:00Z') } = {}) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-weeks-')) });
  const server = createServer({ store, now });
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

test('mondayOf finds the Monday of any day', () => {
  assert.equal(mondayOf('2027-01-06'), '2027-01-04'); // Wednesday
  assert.equal(mondayOf('2027-01-04'), '2027-01-04'); // Monday
  assert.equal(mondayOf('2027-01-10'), '2027-01-04'); // Sunday
});

test('creating a week makes one draft cut per platform', async () => {
  await withServer(async (api, store) => {
    const res = await api('POST', '/api/weeks', {
      weekOf: '2027-01-04', pillar: 'Taking back the web', anchorTitle: 'The My Hyperfix story',
    });
    assert.equal(res.status, 201);
    assert.deepEqual(res.json.cuts.map((c) => c.platform), PLATFORMS);
    assert.ok(res.json.cuts.every((c) => c.status === 'draft' && c.weekOf === '2027-01-04'));
    assert.equal(new Set(res.json.cuts.map((c) => c.id)).size, PLATFORMS.length);
    const saved = await store.load();
    assert.equal(saved.weeks.length, 1);
    assert.equal(saved.cuts.length, PLATFORMS.length);
  });
});

test('a week can only be created once, and only on a Monday', async () => {
  await withServer(async (api) => {
    assert.equal((await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' })).status, 201);
    assert.equal((await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' })).status, 409);
    assert.equal((await api('POST', '/api/weeks', { weekOf: '2027-01-05', pillar: 'x' })).status, 400);
  });
});

test('current week resolves to this Monday with last and next links', async () => {
  await withServer(async (api) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'Taking back the web' });
    const res = await api('GET', '/api/weeks/current');
    assert.equal(res.status, 200);
    assert.equal(res.json.weekOf, '2027-01-04');
    assert.equal(res.json.prev, '2026-12-28');
    assert.equal(res.json.next, '2027-01-11');
    assert.equal(res.json.week.pillar, 'Taking back the web');
    assert.equal(res.json.cuts.length, PLATFORMS.length);
  });
});

test('a week with nothing planned returns an empty board, not an error', async () => {
  await withServer(async (api) => {
    const res = await api('GET', '/api/weeks/2027-01-11');
    assert.equal(res.status, 200);
    assert.equal(res.json.week, null);
    assert.deepEqual(res.json.cuts, []);
    assert.equal(res.json.prev, '2027-01-04');
  });
});

test('board page and its script are served', async () => {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-weeks-')) });
  const server = createServer({ store });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /<script src="\/app\.js"/);
    const js = await fetch(`${base}/app.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);
  } finally { await new Promise((r) => server.close(r)); }
});
