import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { loadSeasons, DRAFT_LEAD_DAYS } from '../seasons.js';
import { seasonMarks, seasonsComingUp, seasonsForBrand } from '../public/route.js';

const NCW = { id: 's1', name: 'National Cookie Week', start: '2027-03-15', end: '2027-03-21', kind: 'awareness', brandIds: ['b1'], sourceUrl: 'https://example.org/ncw', pitchBy: { print: '2026-10-15', podcast: '2027-01-18', online: '2027-02-22' }, prepBy: '2027-03-01', plan: 'secret notes', tagged: 3 };
const ALL = { id: 's2', name: 'Autism Acceptance Month', start: '2027-04-01', end: '2027-04-30', kind: 'awareness', brandIds: [], sourceUrl: 'https://example.org/aam', pitchBy: {}, prepBy: null };

test('seasons come from PR Desk with a draft-by date two weeks before the start; extra fields dropped', async () => {
  let asked;
  const r = await loadSeasons({ from: '2027-03-01', to: '2027-04-30' }, async (url) => { asked = String(url); return { ok: true, status: 200, json: async () => [NCW, ALL] }; });
  assert.equal(asked, 'http://127.0.0.1:5195/api/seasons?from=2027-03-01&to=2027-04-30');
  assert.equal(DRAFT_LEAD_DAYS, 14);
  assert.equal(r.live, true);
  assert.deepEqual(r.seasons[0], { id: 's1', name: 'National Cookie Week', start: '2027-03-15', end: '2027-03-21', kind: 'awareness', brandIds: ['b1'], sourceUrl: 'https://example.org/ncw', prepBy: '2027-03-01', draftBy: '2027-03-01' });
  assert.equal(r.seasons[1].draftBy, '2027-03-18');
});

test('PR Desk down or odd answers: nothing shows, nothing breaks', async () => {
  assert.deepEqual(await loadSeasons({ from: '2027-03-01', to: '2027-03-31' }, async () => { throw new Error('ECONNREFUSED'); }), { seasons: [], live: false });
  const r = await loadSeasons({ from: '2027-03-01', to: '2027-03-31' }, async () => ({ ok: true, json: async () => [{ id: 'x', name: 'Bad', start: 'soon', end: '2027-03-02' }, { ...NCW, sourceUrl: 'javascript:alert(1)' }] }));
  assert.equal(r.seasons.length, 1);
  assert.equal(r.seasons[0].sourceUrl, null);
});

test('calendar marks: days inside a season, and its draft-by day', () => {
  const list = [{ ...NCW, draftBy: '2027-03-01' }];
  assert.deepEqual(seasonMarks('2027-03-17', list), { during: ['National Cookie Week'], draftBy: [] });
  assert.deepEqual(seasonMarks('2027-03-01', list), { during: [], draftBy: ['National Cookie Week'] });
  assert.deepEqual(seasonMarks('2027-03-22', list), { during: [], draftBy: [] });
});

test('coming up: seasons whose draft-by falls in the next 8 weeks, soonest first, until they end', () => {
  const list = [{ ...ALL, draftBy: '2027-03-18' }, { ...NCW, draftBy: '2027-03-01' }];
  assert.deepEqual(seasonsComingUp(list, '2027-01-11').map((s) => s.id), ['s1']);
  assert.deepEqual(seasonsComingUp(list, '2027-02-15').map((s) => s.id), ['s1', 's2']);
  assert.deepEqual(seasonsComingUp(list, '2027-03-22').map((s) => s.id), ['s2']);
  assert.deepEqual(seasonsComingUp(list, '2027-05-03'), []);
});

test('brand focus: a brand sees its own seasons plus ones for every brand', () => {
  const list = [NCW, ALL];
  assert.deepEqual(seasonsForBrand(list, 'b1').map((s) => s.id), ['s1', 's2']);
  assert.deepEqual(seasonsForBrand(list, 'b2').map((s) => s.id), ['s2']);
  assert.deepEqual(seasonsForBrand(list, null).map((s) => s.id), ['s1', 's2']);
});

test('API: GET /api/seasons relays PR Desk and checks the dates', async () => {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-seasons-')) });
  const server = createServer({ store, adapters: {}, seasonsFetch: async () => ({ ok: true, json: async () => [NCW] }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ok = await fetch(`${base}/api/seasons?from=2027-03-01&to=2027-03-31`);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).seasons[0].draftBy, '2027-03-01');
    assert.equal((await fetch(`${base}/api/seasons?from=march&to=2027-03-31`)).status, 400);
  } finally { await new Promise((r) => server.close(r)); }
});

test('Publish shows a Get ahead strip for coming seasons', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<section id="anchor"><\/section>\s*<section id="coming-up"/);
});
