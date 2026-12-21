import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { monthGrid } from '../public/route.js';

const NOW = new Date('2027-01-06T15:00:00Z'); // Wed 10:00 New York

async function withApp(fn) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-cal-')) });
  const server = createServer({ store, now: () => NOW, adapters: {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try { await fn(api); } finally { await new Promise((r) => server.close(r)); }
}

async function approved(api, platform, text = 'Hi') {
  await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
  const [cut] = await api('POST', '/api/posts', { weekOf: '2027-01-04', text, channels: [platform], action: 'approve' }).then((r) => r.json);
  return cut;
}

test('dropping on a day uses that day\'s posting time for the channel', async () => {
  await withApp(async (api) => {
    const cut = await approved(api, 'threads');
    await api('PUT', '/api/posting-times/threads', { fri: ['12:00', '18:30'] });
    const res = await api('POST', `/api/cuts/${cut.id}/move`, { day: '2027-01-08' });
    assert.equal(res.status, 200);
    assert.equal(res.json.scheduledAt, '2027-01-08T17:00:00.000Z');
  });
});

test('a scheduled post keeps its time of day when moved', async () => {
  await withApp(async (api) => {
    const cut = await approved(api, 'bluesky');
    await api('POST', `/api/cuts/${cut.id}/schedule`, { at: '2027-01-07T20:15:00.000Z' }); // Thu 3:15 PM
    const res = await api('POST', `/api/cuts/${cut.id}/move`, { day: '2027-01-09' });
    assert.equal(res.json.scheduledAt, '2027-01-09T20:15:00.000Z');
  });
});

test('with no posting time that day, it goes at 9:00 AM', async () => {
  await withApp(async (api) => {
    const cut = await approved(api, 'bluesky');
    const res = await api('POST', `/api/cuts/${cut.id}/move`, { day: '2027-01-11' });
    assert.equal(res.json.scheduledAt, '2027-01-11T14:00:00.000Z');
  });
});

test('dropping on No date unschedules; drafts and past times are refused', async () => {
  await withApp(async (api) => {
    const cut = await approved(api, 'bluesky');
    await api('POST', `/api/cuts/${cut.id}/move`, { day: '2027-01-11' });
    const off = await api('POST', `/api/cuts/${cut.id}/move`, { day: null });
    assert.equal(off.json.scheduledAt, null);
    // Today's 9:00 AM has already passed.
    assert.equal((await api('POST', `/api/cuts/${cut.id}/move`, { day: '2027-01-06' })).status, 400);
    assert.equal((await api('POST', `/api/cuts/${cut.id}/move`, { day: 'friday' })).status, 400);
    const [draft] = (await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'd', channels: ['threads'], action: 'draft' })).json;
    assert.equal((await api('POST', `/api/cuts/${draft.id}/move`, { day: '2027-01-11' })).status, 409);
  });
});

test('the month view lists posts from every week', async () => {
  await withApp(async (api) => {
    const cut = await approved(api, 'bluesky');
    await api('POST', `/api/cuts/${cut.id}/move`, { day: '2027-01-20' });
    const res = await api('GET', '/api/calendar?month=2027-01');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.map((c) => c.id), [cut.id]);
    assert.equal((await api('GET', '/api/calendar?month=Jan')).status, 400);
  });
});

test('month grid: Monday-first weeks covering the month, posts on their days', () => {
  const grid = monthGrid('2027-01', [
    { id: 'a', status: 'approved', scheduledAt: '2027-01-20T14:00:00.000Z', platform: 'bluesky' },
    { id: 'b', status: 'posted', postedAt: '2027-01-01T23:00:00.000Z', platform: 'threads' },
  ]);
  assert.equal(grid.weeks.length, 5);
  assert.equal(grid.weeks[0][0].date, '2026-12-28');
  assert.equal(grid.weeks[4][6].date, '2027-01-31');
  assert.equal(grid.weeks[0][0].inMonth, false);
  const day = (d) => grid.weeks.flat().find((x) => x.date === d);
  assert.deepEqual(day('2027-01-20').cuts.map((c) => c.id), ['a']);
  assert.deepEqual(day('2027-01-01').cuts.map((c) => c.id), ['b']);
  assert.equal(grid.label, 'January 2027');
});

test('the calendar has Week and Month, a No date tray, and draggable posts', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(html, /data-range="week"/);
  assert.match(html, /data-range="month"/);
  assert.match(html, /id="no-date"/);
  assert.match(app, /draggable/);
  assert.match(app, /\/move`/);
});
