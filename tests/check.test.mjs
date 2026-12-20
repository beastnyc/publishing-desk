import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';

async function withWeek(fn) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-check-')) });
  const server = createServer({ store, now: () => new Date('2027-01-08T20:00:00Z') });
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
  const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'Taking back the web' });
  const cut = (platform) => week.json.cuts.find((c) => c.platform === platform);
  try { await fn(api, cut, store); } finally { await new Promise((r) => server.close(r)); }
}

test('the check lists approved cuts that have no posted link', async () => {
  await withWeek(async (api, cut) => {
    const id = cut('threads').id;
    await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    await api('POST', `/api/cuts/${id}/approve`);
    const res = await api('GET', '/api/weeks/2027-01-04/check');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.unmarkedApproved.map((c) => c.platform), ['threads']);
    assert.equal(res.json.anchorShipped, false);
  });
});

test('saving the check records the answers and marks the anchor shipped', async () => {
  await withWeek(async (api, cut, store) => {
    const res = await api('PUT', '/api/weeks/2027-01-04/check', {
      anchorShipped: true, bestCutId: cut('instagram').id, notes: 'Carousel got 40 saves',
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.bestCutId, cut('instagram').id);
    assert.equal(res.json.checkedAt, '2027-01-08T20:00:00.000Z');
    const data = await store.load();
    assert.equal(data.checks.length, 1);
    assert.equal(data.weeks[0].anchorShipped, true);
    // Saving again updates the same record rather than adding another.
    await api('PUT', '/api/weeks/2027-01-04/check', { anchorShipped: false, bestCutId: null, notes: '' });
    const again = await store.load();
    assert.equal(again.checks.length, 1);
    assert.equal(again.weeks[0].anchorShipped, false);
  });
});

test('the best cut must belong to that week', async () => {
  await withWeek(async (api) => {
    const res = await api('PUT', '/api/weeks/2027-01-04/check', { anchorShipped: true, bestCutId: 'someone-else' });
    assert.equal(res.status, 400);
  });
});

test('checking a week that was never planned is a 404', async () => {
  await withWeek(async (api) => {
    const res = await api('GET', '/api/weeks/2027-01-11/check');
    assert.equal(res.status, 404);
    assert.equal(res.json.error, 'No such week');
  });
});

test('monthly numbers save once per month', async () => {
  await withWeek(async (api, cut, store) => {
    const first = await api('PUT', '/api/monthly/2027-01', { substackSubscribers: 120, siteVisits: 900 });
    assert.equal(first.status, 200);
    await api('PUT', '/api/monthly/2027-01', { substackSubscribers: 125, siteVisits: 950 });
    const data = await store.load();
    assert.deepEqual(data.monthly, [{ month: '2027-01', substackSubscribers: 125, siteVisits: 950 }]);
    const list = await api('GET', '/api/monthly');
    assert.equal(list.json.length, 1);
  });
});

test('monthly numbers must be whole numbers, zero or more', async () => {
  await withWeek(async (api) => {
    assert.equal((await api('PUT', '/api/monthly/2027-01', { substackSubscribers: -1, siteVisits: 3 })).status, 400);
    assert.equal((await api('PUT', '/api/monthly/2027-01', { substackSubscribers: 1.5, siteVisits: 3 })).status, 400);
    assert.equal((await api('PUT', '/api/monthly/2027-13', { substackSubscribers: 1, siteVisits: 3 })).status, 400);
  });
});

test('the check says when this month still needs its numbers', async () => {
  await withWeek(async (api) => {
    assert.equal((await api('GET', '/api/weeks/2027-01-04/check')).json.monthlyDue, '2027-01');
    await api('PUT', '/api/monthly/2027-01', { substackSubscribers: 1, siteVisits: 1 });
    assert.equal((await api('GET', '/api/weeks/2027-01-04/check')).json.monthlyDue, null);
  });
});
