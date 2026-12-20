import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';

async function withWeek(fn) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-cuts-')) });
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
  const week = await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'Taking back the web' });
  const cut = (platform) => week.json.cuts.find((c) => c.platform === platform);
  try { await fn(api, cut); } finally { await new Promise((r) => server.close(r)); }
}

test('editing a cut saves its text', async () => {
  await withWeek(async (api, cut) => {
    const res = await api('PATCH', `/api/cuts/${cut('threads').id}`, { text: 'Own your address.' });
    assert.equal(res.status, 200);
    assert.equal(res.json.text, 'Own your address.');
    assert.equal(res.json.status, 'draft');
  });
});

test('an empty cut cannot be approved', async () => {
  await withWeek(async (api, cut) => {
    const res = await api('POST', `/api/cuts/${cut('threads').id}/approve`);
    assert.equal(res.status, 409);
  });
});

test('posting without approval is refused', async () => {
  await withWeek(async (api, cut) => {
    const id = cut('threads').id;
    await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    const res = await api('POST', `/api/cuts/${id}/posted`, { url: 'https://www.threads.net/@biancaeast_/post/1' });
    assert.equal(res.status, 409);
    assert.match(res.json.error, /approve/i);
  });
});

test('approve then mark posted records the link and time', async () => {
  await withWeek(async (api, cut) => {
    const id = cut('threads').id;
    await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    const approved = await api('POST', `/api/cuts/${id}/approve`);
    assert.equal(approved.status, 200);
    assert.equal(approved.json.status, 'approved');
    assert.match(approved.json.approvedFingerprint, /^[0-9a-f]{64}$/);
    const posted = await api('POST', `/api/cuts/${id}/posted`, { url: 'https://www.threads.net/@biancaeast_/post/1' });
    assert.equal(posted.status, 200);
    assert.equal(posted.json.status, 'posted');
    assert.equal(posted.json.postedUrl, 'https://www.threads.net/@biancaeast_/post/1');
    assert.equal(posted.json.postedAt, '2027-01-06T15:00:00.000Z');
  });
});

test('editing approved text sends it back to draft', async () => {
  await withWeek(async (api, cut) => {
    const id = cut('threads').id;
    await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    await api('POST', `/api/cuts/${id}/approve`);
    const edited = await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address!' });
    assert.equal(edited.json.status, 'draft');
    assert.equal(edited.json.approvedFingerprint, null);
    const res = await api('POST', `/api/cuts/${id}/posted`, { url: 'https://example.com/p' });
    assert.equal(res.status, 409);
  });
});

test('saving the same approved text again keeps the approval', async () => {
  await withWeek(async (api, cut) => {
    const id = cut('threads').id;
    await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    await api('POST', `/api/cuts/${id}/approve`);
    const same = await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    assert.equal(same.json.status, 'approved');
  });
});

test('the posted link must be an https URL', async () => {
  await withWeek(async (api, cut) => {
    const id = cut('threads').id;
    await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    await api('POST', `/api/cuts/${id}/approve`);
    assert.equal((await api('POST', `/api/cuts/${id}/posted`, { url: 'javascript:alert(1)' })).status, 400);
    assert.equal((await api('POST', `/api/cuts/${id}/posted`, {})).status, 400);
  });
});

test('a posted cut can no longer be edited', async () => {
  await withWeek(async (api, cut) => {
    const id = cut('threads').id;
    await api('PATCH', `/api/cuts/${id}`, { text: 'Own your address.' });
    await api('POST', `/api/cuts/${id}/approve`);
    await api('POST', `/api/cuts/${id}/posted`, { url: 'https://example.com/p' });
    assert.equal((await api('PATCH', `/api/cuts/${id}`, { text: 'changed' })).status, 409);
  });
});

test('skip marks a cut skipped, and editing brings it back to draft', async () => {
  await withWeek(async (api, cut) => {
    const id = cut('tiktok').id;
    const skipped = await api('POST', `/api/cuts/${id}/skip`);
    assert.equal(skipped.json.status, 'skipped');
    const edited = await api('PATCH', `/api/cuts/${id}`, { text: 'Talking video outline' });
    assert.equal(edited.json.status, 'draft');
  });
});

test('an unknown cut id is a 404', async () => {
  await withWeek(async (api) => {
    const res = await api('POST', '/api/cuts/nope/approve');
    assert.equal(res.status, 404);
    assert.equal(res.json.error, 'No such cut');
  });
});
