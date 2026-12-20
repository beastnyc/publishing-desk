import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';

const DRAFTS = [
  { project: 'genre-less', projectTitle: 'Genre-less', card: 'c_hyper', title: 'The My Hyperfix story', words: 900, preview: 'Why it exists…' },
  { project: 'margot-drafts', projectTitle: 'Margot drafts', card: 'c_threads', title: 'Threads: My Hyperfix', words: 40, preview: 'Own your address…' },
];
const TEXTS = {
  'genre-less/c_hyper': 'Why My Hyperfix exists.\n\nIt is for people with too many interests.',
  'margot-drafts/c_threads': 'Own your address. A personal site is the one feed nobody sorts for you.',
};

async function fakeWritingHome() {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/drafts') return res.end(JSON.stringify({ drafts: DRAFTS }));
    const m = req.url.match(/^\/api\/projects\/([^/]+)\/text\/([^/]+)$/);
    if (m && TEXTS[`${m[1]}/${m[2]}`] !== undefined) return res.end(JSON.stringify({ text: TEXTS[`${m[1]}/${m[2]}`] }));
    res.statusCode = 404; res.end('{"error":"no"}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

async function withApp(fn, { writingHomeUrl } = {}) {
  const wh = writingHomeUrl ? null : await fakeWritingHome();
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-wh-')) });
  const server = createServer({ store, now: () => new Date('2027-01-06T15:00:00Z'), writingHomeUrl: writingHomeUrl ?? wh.url });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, {
      method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try { await fn(api, store); } finally {
    await new Promise((r) => server.close(r));
    if (wh) await wh.close();
  }
}

test('lists Writing Home drafts to pick from', async () => {
  await withApp(async (api) => {
    const res = await api('GET', '/api/writing-home/drafts');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.map((d) => d.title), ['The My Hyperfix story', 'Threads: My Hyperfix']);
  });
});

test('picking the anchor sets its title and fills the empty Substack cut with the piece', async () => {
  await withApp(async (api, store) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'Taking back the web' });
    const res = await api('POST', '/api/weeks/2027-01-04/anchor', { project: 'genre-less', card: 'c_hyper' });
    assert.equal(res.status, 200);
    assert.equal(res.json.week.anchorTitle, 'The My Hyperfix story');
    assert.equal(res.json.week.anchorWritingHomeId, 'genre-less/c_hyper');
    const substack = res.json.cuts.find((c) => c.platform === 'substack');
    assert.equal(substack.text, TEXTS['genre-less/c_hyper']);
    assert.equal(substack.status, 'draft');
    assert.equal((await store.load()).cuts.length, 6);
  });
});

test('picking the anchor again never overwrites Substack text you changed', async () => {
  await withApp(async (api) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    const first = await api('POST', '/api/weeks/2027-01-04/anchor', { project: 'genre-less', card: 'c_hyper' });
    const substack = first.json.cuts.find((c) => c.platform === 'substack');
    await api('PATCH', `/api/cuts/${substack.id}`, { text: 'My own intro, then the piece.' });
    const again = await api('POST', '/api/weeks/2027-01-04/anchor', { project: 'genre-less', card: 'c_hyper' });
    assert.equal(again.json.cuts.find((c) => c.platform === 'substack').text, 'My own intro, then the piece.');
    assert.equal(again.json.cuts.length, 6);
  });
});

test('pulling a Margot draft into a cut marks it drafted by Margot and needs your approval', async () => {
  await withApp(async (api) => {
    const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    const threads = week.json.cuts.find((c) => c.platform === 'threads');
    await api('PATCH', `/api/cuts/${threads.id}`, { text: 'old' });
    await api('POST', `/api/cuts/${threads.id}/approve`);
    const res = await api('POST', `/api/cuts/${threads.id}/import`, { project: 'margot-drafts', card: 'c_threads' });
    assert.equal(res.status, 200);
    assert.equal(res.json.text, TEXTS['margot-drafts/c_threads']);
    assert.equal(res.json.draftedBy, 'margot');
    assert.equal(res.json.writingHomeRef, 'margot-drafts/c_threads');
    assert.equal(res.json.status, 'draft');
    const again = await api('POST', `/api/cuts/${threads.id}/import`, { project: 'genre-less', card: 'c_hyper' });
    assert.equal(again.json.draftedBy, 'bianca');
  });
});

test('a piece that is not in Writing Home is a 404', async () => {
  await withApp(async (api) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    const res = await api('POST', '/api/weeks/2027-01-04/anchor', { project: 'genre-less', card: 'nope' });
    assert.equal(res.status, 404);
    assert.equal(res.json.error, "That piece isn't in Writing Home");
  });
});

test('when Writing Home is down, the app says so and the board still works', async () => {
  await withApp(async (api) => {
    const res = await api('GET', '/api/writing-home/drafts');
    assert.equal(res.status, 503);
    assert.equal(res.json.error, 'Writing Home not reachable');
    assert.equal((await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' })).status, 201);
    const anchor = await api('POST', '/api/weeks/2027-01-04/anchor', { project: 'genre-less', card: 'c_hyper' });
    assert.equal(anchor.status, 503);
  }, { writingHomeUrl: 'http://127.0.0.1:9' });
});
