import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { ideaColumns } from '../public/route.js';

const NOW = new Date('2027-01-06T15:00:00Z');
const KEY = 'test-key';

async function withApp(fn) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-ideas-')) });
  const server = createServer({ store, now: () => NOW, adapters: {}, ideasKey: KEY });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try { await fn(api); } finally { await new Promise((r) => server.close(r)); }
}

test('Bianca can add her own idea from the board, outside Margot\'s daily limit', async () => {
  await withApp(async (api) => {
    for (let i = 0; i < 7; i++) {
      const res = await api('POST', '/api/ideas/mine', { text: `My idea ${i}` });
      assert.equal(res.status, 201);
      assert.equal(res.json.author, 'bianca');
      assert.equal(res.json.status, 'kept');
    }
    assert.equal((await api('POST', '/api/ideas/mine', { text: '  ' })).status, 400);
  });
});

test('ideas can move to Drafting and back', async () => {
  await withApp(async (api) => {
    const idea = (await api('POST', '/api/ideas/mine', { text: 'x' })).json;
    assert.equal((await api('PATCH', `/api/ideas/${idea.id}`, { status: 'drafting' })).json.status, 'drafting');
    assert.equal((await api('PATCH', `/api/ideas/${idea.id}`, { status: 'kept' })).json.status, 'kept');
  });
});

test('making posts from an idea links them and moves the idea along', async () => {
  await withApp(async (api) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    const a = (await api('POST', '/api/ideas/mine', { text: 'A' })).json;
    const drafts = await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'A post', channels: ['threads'], action: 'draft', ideaId: a.id });
    assert.equal(drafts.json[0].ideaId, a.id);
    const ideas = (await api('GET', '/api/ideas')).json;
    assert.equal(ideas.find((i) => i.id === a.id).status, 'drafting');

    const b = (await api('POST', '/api/ideas/mine', { text: 'B' })).json;
    await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'B post', channels: ['threads'], action: 'approve', ideaId: b.id });
    const after = (await api('GET', '/api/ideas')).json.find((i) => i.id === b.id);
    assert.equal(after.status, 'used');
    assert.equal(after.usedInWeek, '2027-01-04');

    assert.equal((await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'x', channels: ['threads'], action: 'draft', ideaId: 'nope' })).status, 404);
  });
});

test('board columns: Margot\'s new ideas, Saved, Drafting, Used; dismissed hidden', () => {
  const ideas = [
    { id: '1', status: 'new' }, { id: '2', status: 'kept' }, { id: '3', status: 'drafting' },
    { id: '4', status: 'used' }, { id: '5', status: 'dismissed' }, { id: '6', status: 'new' },
  ];
  assert.deepEqual(ideaColumns(ideas).map((c) => [c.key, c.label, c.ideas.map((i) => i.id)]), [
    ['new', 'New ideas', ['1', '6']],
    ['kept', 'Saved', ['2']],
    ['drafting', 'Drafting', ['3']],
    ['used', 'Used', ['4']],
  ]);
});

test('the Create screen is a board with an add box and Make a post', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(html, /id="idea-board"/);
  assert.match(html, /<form id="new-idea"/);
  assert.match(app, /Make a post/);
  assert.match(app, /ideaId/);
});
