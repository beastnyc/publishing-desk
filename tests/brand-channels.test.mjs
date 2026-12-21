import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { addChannel, destinationsOf, editDestination } from '../destinations.js';
import { loadBrands } from '../brands.js';

const BRANDS = [
  { id: 'b1', name: 'Bianca East', kind: 'personal', status: 'live', pressEmail: 'x@example.com' },
  { id: 'b2', name: 'My Hyperfix', kind: 'project', status: 'in progress' },
];
const prDesk = (list = BRANDS) => async (url) => {
  assert.equal(String(url), 'http://127.0.0.1:5195/api/brands');
  return { ok: true, status: 200, json: async () => list };
};
const prDeskDown = async () => { throw new Error('connect ECONNREFUSED'); };

test('every channel says which platform it is on; your six are platforms, sites are sites', () => {
  const data = {};
  const kinds = Object.fromEntries(destinationsOf(data).map((d) => [d.id, d.platform]));
  assert.equal(kinds.instagram, 'instagram');
  assert.equal(kinds.github, 'github');
  assert.equal(kinds.myhyperfix, 'site');
});

test('older data files get the platform filled in too', () => {
  const data = { destinations: [{ id: 'threads', name: 'Threads', weekly: true, active: true }, { id: 'manyfold', name: 'Manyfold', weekly: false, active: true }] };
  assert.deepEqual(destinationsOf(data).map((d) => d.platform), ['threads', 'site']);
});

test('add a channel to a brand: platform plus handle, not added to every week', () => {
  const data = {};
  const ch = addChannel(data, { brandId: 'b2', platform: 'instagram', handle: '@myhyperfix' });
  assert.deepEqual({ ...ch }, { id: 'instagram-myhyperfix', name: 'Instagram', platform: 'instagram', handle: '@myhyperfix', brandId: 'b2', format: '', url: null, weekly: false, active: true });
  assert.throws(() => addChannel(data, { brandId: 'b2', platform: 'instagram', handle: '@MyHyperfix' }), /already/);
  assert.throws(() => addChannel(data, { brandId: 'b2', platform: 'myspace', handle: 'x' }), /platform/i);
  assert.throws(() => addChannel(data, { brandId: 'b2', platform: 'threads', handle: '  ' }), /handle/i);
  assert.throws(() => addChannel(data, { brandId: '', platform: 'threads', handle: 'x' }), /brand/i);
});

test('move a channel to another brand, or back to none; change its handle', () => {
  const data = {};
  assert.equal(editDestination(data, 'threads', { brandId: 'b2' }).brandId, 'b2');
  assert.equal(editDestination(data, 'threads', { brandId: null }).brandId, null);
  assert.equal(editDestination(data, 'threads', { handle: '@biancaeast_' }).handle, '@biancaeast_');
  assert.throws(() => editDestination(data, 'threads', { brandId: 7 }), /brand/i);
});

test('brands come from PR Desk and are remembered (names only) for when it is down', async () => {
  const data = {};
  const live = await loadBrands(data, prDesk());
  assert.equal(live.live, true);
  assert.deepEqual(live.brands, [{ id: 'b1', name: 'Bianca East', kind: 'personal' }, { id: 'b2', name: 'My Hyperfix', kind: 'project' }]);
  assert.deepEqual(data.brands, live.brands);
  const down = await loadBrands(data, prDeskDown);
  assert.deepEqual(down, { brands: live.brands, live: false });
  assert.deepEqual(await loadBrands({}, prDeskDown), { brands: [], live: false });
});

test('a bad answer from PR Desk does not wipe the remembered brands', async () => {
  const data = { brands: [{ id: 'b1', name: 'Bianca East', kind: 'personal' }] };
  const r = await loadBrands(data, async () => ({ ok: false, status: 500, json: async () => ({}) }));
  assert.equal(r.live, false);
  assert.equal(data.brands.length, 1);
});

async function withApp(fn, opts = {}) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-brands-')) });
  const server = createServer({ store, now: () => new Date('2027-01-06T15:00:00Z'), adapters: {}, ...opts });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try { await fn(api, store); } finally { await new Promise((r) => server.close(r)); }
}

test('API: GET /api/brands, POST /api/channels, and the board knows each channel', async () => {
  await withApp(async (api, store) => {
    const b = await api('GET', '/api/brands');
    assert.equal(b.status, 200);
    assert.equal(b.json.live, true);
    assert.equal(b.json.brands[1].name, 'My Hyperfix');
    const c = await api('POST', '/api/channels', { brandId: 'b2', platform: 'substack', handle: 'myhyperfix' });
    assert.equal(c.status, 201);
    assert.equal(c.json.id, 'substack-myhyperfix');
    const bad = await api('POST', '/api/channels', { brandId: 'b2', platform: 'substack' });
    assert.equal(bad.status, 400);
    const saved = await store.load();
    assert.equal(saved.destinations.find((d) => d.id === 'substack-myhyperfix').brandId, 'b2');
  }, { brandsFetch: prDesk() });
});

test('API: PR Desk down still answers, with no live flag', async () => {
  await withApp(async (api) => {
    const b = await api('GET', '/api/brands');
    assert.deepEqual(b.json, { brands: [], live: false });
  }, { brandsFetch: prDeskDown });
});
