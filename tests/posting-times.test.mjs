import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { nextSlots, setPostingTimes, zonedTime } from '../posting-times.js';

// Wednesday 2027-01-06, 10:00 in New York (15:00 UTC).
const NOW = new Date('2027-01-06T15:00:00Z');

test('a New York wall-clock time becomes the right instant, winter and summer', () => {
  assert.equal(zonedTime('2027-01-06', '09:00').toISOString(), '2027-01-06T14:00:00.000Z');
  assert.equal(zonedTime('2027-07-06', '09:00').toISOString(), '2027-07-06T13:00:00.000Z');
});

test('next slots come in time order, start after now, and skip days with no times', () => {
  const schedule = { mon: ['09:00'], wed: ['09:00', '18:30'], fri: ['12:00'] };
  const slots = nextSlots(schedule, NOW, 4).map((d) => d.toISOString());
  assert.deepEqual(slots, [
    '2027-01-06T23:30:00.000Z', // Wed 18:30 (9:00 already passed)
    '2027-01-08T17:00:00.000Z', // Fri 12:00
    '2027-01-11T14:00:00.000Z', // Mon 9:00
    '2027-01-13T14:00:00.000Z', // Wed 9:00
  ]);
});

test('no times set means no slots', () => {
  assert.deepEqual(nextSlots({}, NOW, 5), []);
});

test('posting times are checked, sorted and deduplicated', () => {
  const data = { destinations: undefined, postingTimes: {} };
  const saved = setPostingTimes(data, 'instagram', { mon: ['18:00', '09:00', '09:00'], sun: [] });
  assert.deepEqual(saved, { mon: ['09:00', '18:00'] });
  assert.throws(() => setPostingTimes(data, 'instagram', { mon: ['9am'] }), /HH:MM/);
  assert.throws(() => setPostingTimes(data, 'instagram', { mon: ['24:00'] }), /HH:MM/);
  assert.throws(() => setPostingTimes(data, 'instagram', { someday: ['09:00'] }), /day/);
  assert.throws(() => setPostingTimes(data, 'myspace', { mon: ['09:00'] }), /No such channel/);
});

async function withApp(fn) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-times-')) });
  const server = createServer({ store, now: () => NOW, adapters: {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, {
      method, headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try { await fn(api); } finally { await new Promise((r) => server.close(r)); }
}

test('posting times start empty and can be saved per channel', async () => {
  await withApp(async (api) => {
    assert.deepEqual((await api('GET', '/api/posting-times')).json, {});
    const put = await api('PUT', '/api/posting-times/threads', { wed: ['18:30'], fri: ['12:00'] });
    assert.equal(put.status, 200);
    assert.deepEqual((await api('GET', '/api/posting-times')).json, { threads: { wed: ['18:30'], fri: ['12:00'] } });
    assert.equal((await api('PUT', '/api/posting-times/threads', { wed: ['soon'] })).status, 400);
  });
});

test('Add to queue puts an approved post in the next free slot of its channel', async () => {
  await withApp(async (api) => {
    const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    const a = week.json.cuts.find((c) => c.platform === 'threads');
    await api('PUT', '/api/posting-times/threads', { wed: ['18:30'], fri: ['12:00'] });

    // Not approved yet: refused.
    assert.equal((await api('POST', `/api/cuts/${a.id}/queue`)).status, 409);

    await api('PATCH', `/api/cuts/${a.id}`, { text: 'First' });
    await api('POST', `/api/cuts/${a.id}/approve`);
    const first = await api('POST', `/api/cuts/${a.id}/queue`);
    assert.equal(first.status, 200);
    assert.equal(first.json.scheduledAt, '2027-01-06T23:30:00.000Z');

    const slots = await api('GET', '/api/posting-times/threads/next?count=3');
    assert.deepEqual(slots.json.map((s) => [s.at, s.cutId ?? null]), [
      ['2027-01-06T23:30:00.000Z', a.id],
      ['2027-01-08T17:00:00.000Z', null],
      ['2027-01-13T23:30:00.000Z', null],
    ]);

  });
});

test('Add to queue with no posting times says to set them', async () => {
  await withApp(async (api) => {
    const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    const cut = week.json.cuts.find((c) => c.platform === 'bluesky');
    await api('PATCH', `/api/cuts/${cut.id}`, { text: 'Hi' });
    await api('POST', `/api/cuts/${cut.id}/approve`);
    const res = await api('POST', `/api/cuts/${cut.id}/queue`);
    assert.equal(res.status, 409);
    assert.match(res.json.error, /posting times/i);
  });
});
