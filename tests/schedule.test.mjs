import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { weekDays, placeOnCalendar, queueTabs } from '../public/route.js';

const NOW = new Date('2027-01-06T15:00:00Z'); // Wed Jan 6, 10:00 in New York

async function withWeek(fn) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-sched-')) });
  const server = createServer({ store, now: () => NOW });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'Taking back the web' });
  const id = week.json.cuts.find((c) => c.platform === 'bluesky').id;
  try { await fn(api, id); } finally { await new Promise((r) => server.close(r)); }
}

test('only approved text can be scheduled', async () => {
  await withWeek(async (api, id) => {
    await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    const early = await api('POST', `/api/cuts/${id}/schedule`, { at: '2027-01-07T14:00:00.000Z' });
    assert.equal(early.status, 409);
    assert.match(early.json.error, /Approve/);
    await api('POST', `/api/cuts/${id}/approve`);
    const ok = await api('POST', `/api/cuts/${id}/schedule`, { at: '2027-01-07T14:00:00.000Z' });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.status, 'approved');
    assert.equal(ok.json.scheduledAt, '2027-01-07T14:00:00.000Z');
  });
});

test('a time in the past or a bad time is refused; null unschedules', async () => {
  await withWeek(async (api, id) => {
    await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    await api('POST', `/api/cuts/${id}/approve`);
    assert.equal((await api('POST', `/api/cuts/${id}/schedule`, { at: '2027-01-05T14:00:00.000Z' })).status, 400);
    assert.equal((await api('POST', `/api/cuts/${id}/schedule`, { at: 'tomorrow' })).status, 400);
    await api('POST', `/api/cuts/${id}/schedule`, { at: '2027-01-08T14:00:00.000Z' });
    const off = await api('POST', `/api/cuts/${id}/schedule`, { at: null });
    assert.equal(off.status, 200);
    assert.equal(off.json.scheduledAt, null);
  });
});

test('editing scheduled text sends it back to draft and off the calendar', async () => {
  await withWeek(async (api, id) => {
    await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    await api('POST', `/api/cuts/${id}/approve`);
    await api('POST', `/api/cuts/${id}/schedule`, { at: '2027-01-08T14:00:00.000Z' });
    const edited = await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address!' });
    assert.equal(edited.json.status, 'draft');
    assert.equal(edited.json.scheduledAt, null);
  });
});

test('skipping a scheduled post takes it off the calendar', async () => {
  await withWeek(async (api, id) => {
    await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    await api('POST', `/api/cuts/${id}/approve`);
    await api('POST', `/api/cuts/${id}/schedule`, { at: '2027-01-08T14:00:00.000Z' });
    const skipped = await api('POST', `/api/cuts/${id}/skip`);
    assert.equal(skipped.json.scheduledAt, null);
  });
});

test('calendar days run Monday to Sunday', () => {
  const days = weekDays('2027-01-04');
  assert.equal(days.length, 7);
  assert.deepEqual(days.map((d) => d.date), ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10']);
  assert.equal(days[0].label, 'Mon 4');
});

test('posts land on their New York day; the rest wait in the unscheduled strip', () => {
  const cuts = [
    { id: 'a', status: 'approved', scheduledAt: '2027-01-08T02:30:00.000Z' }, // Thu Jan 7, 9:30 PM in New York
    { id: 'b', status: 'posted', postedAt: '2027-01-05T17:00:00.000Z' },
    { id: 'c', status: 'draft', scheduledAt: null },
    { id: 'd', status: 'skipped' },
  ];
  const { days, unscheduled } = placeOnCalendar('2027-01-04', cuts);
  assert.deepEqual(days.find((d) => d.date === '2027-01-07').cuts.map((c) => c.id), ['a']);
  assert.equal(days.find((d) => d.date === '2027-01-07').cuts[0].time, '9:30 PM');
  assert.deepEqual(days.find((d) => d.date === '2027-01-05').cuts.map((c) => c.id), ['b']);
  assert.deepEqual(unscheduled.map((c) => c.id), ['c'], 'skipped posts are left off');
});

test('the queue gets a Scheduled tab between Approved and Published', () => {
  const tabs = queueTabs([{ status: 'approved', scheduledAt: '2027-01-08T14:00:00.000Z' }, { status: 'approved', scheduledAt: null }]);
  assert.deepEqual(tabs.map((t) => [t.key, t.count]), [['draft', 0], ['approved', 1], ['scheduled', 1], ['posted', 0], ['skipped', 0]]);
});

test('the week screen has a Calendar / Queue switch and a calendar grid', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<div id="mode" class="tabs" role="tablist"/);
  assert.match(html, /<div id="calendar"/);
  assert.match(html, /<div id="unscheduled"/);
});

test('a post scheduled for another week is not called unscheduled', () => {
  const cuts = [{ id: 'x', status: 'approved', scheduledAt: '2027-01-14T15:00:00.000Z' }];
  const { unscheduled, elsewhere } = placeOnCalendar('2027-01-04', cuts);
  assert.deepEqual(unscheduled, []);
  assert.equal(elsewhere[0].id, 'x');
  assert.equal(elsewhere[0].when, 'Thu, Jan 14, 10:00 AM');
});
