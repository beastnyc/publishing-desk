import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';

const T0 = new Date('2027-01-06T15:00:00Z');

function fakeAdapter({ fail = null } = {}) {
  const calls = [];
  return {
    calls,
    async publish({ text, key }) {
      calls.push({ text, key });
      if (fail) throw new Error(fail);
      return { url: `https://bsky.app/profile/biancaeast.com/post/${key}` };
    },
  };
}

async function setup({ adapters, clock = { now: T0 } } = {}) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-pub-')) });
  const server = createServer({ store, now: () => clock.now, adapters });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'Taking back the web' });
  const id = (platform) => week.json.cuts.find((c) => c.platform === platform).id;
  const ready = async (platform, text = 'Own your address.', at = '2027-01-06T16:00:00.000Z') => {
    await api('PATCH', `/api/cuts/${id(platform)}`, { text });
    await api('POST', `/api/cuts/${id(platform)}/approve`);
    if (at) await api('POST', `/api/cuts/${id(platform)}/schedule`, { at });
    return id(platform);
  };
  const cut = async (cid) => (await store.load()).cuts.find((c) => c.id === cid);
  const close = () => new Promise((r) => server.close(r));
  return { server, api, ready, cut, close, clock, store };
}

test('nothing is published before its time', async () => {
  const bluesky = fakeAdapter();
  const s = await setup({ adapters: { bluesky } });
  try {
    await s.ready('bluesky');
    const report = await s.server.publisher.publishDue();
    assert.deepEqual(report.published, []);
    assert.equal(bluesky.calls.length, 0);
  } finally { await s.close(); }
});

test('at its time, an approved scheduled post is published and marked posted with its live link', async () => {
  const bluesky = fakeAdapter();
  const s = await setup({ adapters: { bluesky } });
  try {
    const id = await s.ready('bluesky');
    s.clock.now = new Date('2027-01-06T16:00:30Z');
    const report = await s.server.publisher.publishDue();
    assert.deepEqual(report.published, [id]);
    assert.equal(bluesky.calls[0].text, 'Own your address.');
    const c = await s.cut(id);
    assert.equal(c.status, 'posted');
    assert.match(c.postedUrl, /^https:\/\/bsky\.app\/profile\/biancaeast\.com\/post\//);
    assert.equal(c.publishedBy, 'desk');
    // A second run does not post it again.
    await s.server.publisher.publishDue();
    assert.equal(bluesky.calls.length, 1);
  } finally { await s.close(); }
});

test('text changed behind the gate is never published', async () => {
  const bluesky = fakeAdapter();
  const s = await setup({ adapters: { bluesky } });
  try {
    const id = await s.ready('bluesky');
    const data = await s.store.load();
    data.cuts.find((c) => c.id === id).text = 'Something you never approved';
    await s.store.save(data);
    s.clock.now = new Date('2027-01-06T16:01:00Z');
    const report = await s.server.publisher.publishDue();
    assert.equal(bluesky.calls.length, 0);
    assert.deepEqual(report.published, []);
    const c = await s.cut(id);
    assert.notEqual(c.status, 'posted');
    assert.match(c.publishError, /changed after you approved/);
  } finally { await s.close(); }
});

test('a channel with no publisher set up is left for you', async () => {
  const s = await setup({ adapters: {} });
  try {
    const id = await s.ready('threads');
    s.clock.now = new Date('2027-01-06T16:01:00Z');
    const report = await s.server.publisher.publishDue();
    assert.deepEqual(report.published, []);
    const c = await s.cut(id);
    assert.equal(c.status, 'approved');
    assert.match(c.publishError, /isn't connected yet/);
  } finally { await s.close(); }
});

test('a refused post goes back to Approved with the error, off the calendar', async () => {
  const bluesky = fakeAdapter({ fail: 'Bluesky said: InvalidToken' });
  const s = await setup({ adapters: { bluesky } });
  try {
    const id = await s.ready('bluesky');
    s.clock.now = new Date('2027-01-06T16:01:00Z');
    const report = await s.server.publisher.publishDue();
    assert.deepEqual(report.failed, [id]);
    const c = await s.cut(id);
    assert.equal(c.status, 'approved');
    assert.equal(c.scheduledAt, null);
    assert.match(c.publishError, /InvalidToken/);
  } finally { await s.close(); }
});

test('more than 6 hours late, it waits for you instead of posting', async () => {
  const bluesky = fakeAdapter();
  const s = await setup({ adapters: { bluesky } });
  try {
    const id = await s.ready('bluesky');
    s.clock.now = new Date('2027-01-06T22:30:00Z');
    await s.server.publisher.publishDue();
    assert.equal(bluesky.calls.length, 0);
    const c = await s.cut(id);
    assert.equal(c.status, 'approved');
    assert.equal(c.scheduledAt, null);
    assert.match(c.publishError, /missed its time/i);
  } finally { await s.close(); }
});

test('Publish now posts an approved post right away; drafts are refused', async () => {
  const bluesky = fakeAdapter();
  const s = await setup({ adapters: { bluesky } });
  try {
    const id = await s.ready('bluesky', 'Right now.', null);
    const res = await s.api('POST', `/api/cuts/${id}/publish`);
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'posted');
    await s.api('PATCH', `/api/cuts/${(await s.store.load()).cuts.find((c) => c.platform === 'threads').id}`, { text: 'draft' });
    const draftId = (await s.store.load()).cuts.find((c) => c.platform === 'threads').id;
    const refused = await s.api('POST', `/api/cuts/${draftId}/publish`);
    assert.equal(refused.status, 409);
  } finally { await s.close(); }
});

test('the same publish key is reused on a retry, so a post is never made twice', async () => {
  const bluesky = fakeAdapter({ fail: 'network down' });
  const s = await setup({ adapters: { bluesky } });
  try {
    const id = await s.ready('bluesky', 'Retry me.', null);
    await s.api('POST', `/api/cuts/${id}/publish`);
    const key = (await s.cut(id)).publishKey;
    assert.ok(key);
    await s.api('POST', `/api/cuts/${id}/publish`);
    assert.deepEqual(bluesky.calls.map((c) => c.key), [key, key]);
  } finally { await s.close(); }
});

test('the board says which channels can publish on their own', async () => {
  const s = await setup({ adapters: { bluesky: fakeAdapter() } });
  try {
    const board = await s.api('GET', '/api/weeks/2027-01-04');
    assert.deepEqual(board.json.autoPublish, ['bluesky']);
    const created = await s.api('POST', '/api/weeks', { weekOf: '2027-01-11', pillar: 'Making stories' });
    assert.deepEqual(created.json.autoPublish, ['bluesky'], 'a newly planned week knows too');
  } finally { await s.close(); }
});
