import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';

async function withApp(fn, opts = {}) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-margot-')) });
  const server = createServer({ store, now: () => new Date('2027-01-06T15:00:00Z'), adapters: {}, ...opts });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try { await fn(api); } finally { await new Promise((r) => server.close(r)); }
}

function fakeGateway(reply) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: reply } }] }) };
  };
  return { calls, fetchImpl };
}

test('without the gateway token, Ask Margot says she is not connected', async () => {
  await withApp(async (api) => {
    const res = await api('POST', '/api/margot/suggest', { task: 'shorten', text: 'Hi', channel: 'bluesky' });
    assert.equal(res.status, 503);
    assert.match(res.json.error, /Margot isn't connected/);
  }, { margot: { token: '' } });
});

test('shorten: sends the text, channel and limit to Margot and returns her suggestion', async () => {
  const gw = fakeGateway('Shorter version.');
  await withApp(async (api) => {
    const res = await api('POST', '/api/margot/suggest', { task: 'shorten', text: 'A long post about restarting.', channel: 'bluesky' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { text: 'Shorter version.', by: 'margot' });
    const call = gw.calls[0];
    assert.equal(call.url, 'http://127.0.0.1:18789/v1/chat/completions');
    assert.equal(call.init.headers.authorization, 'Bearer tok');
    assert.equal(call.body.model, 'openclaw/strategist');
    assert.equal(call.body.user, 'publishing-desk');
    const prompt = call.body.messages.map((m) => m.content).join('\n');
    assert.match(prompt, /A long post about restarting\./);
    assert.match(prompt, /Bluesky/);
    assert.match(prompt, /300/);
  }, { margot: { token: 'tok', fetchImpl: gw.fetchImpl } });
});

test('draft from an idea includes the idea and its source label', async () => {
  const gw = fakeGateway('Draft text');
  await withApp(async (api) => {
    const idea = (await api('POST', '/api/ideas/mine', { text: 'Why I restart projects' })).json;
    const res = await api('POST', '/api/margot/suggest', { task: 'draft', ideaId: idea.id, channel: 'threads' });
    assert.equal(res.json.text, 'Draft text');
    assert.match(gw.calls[0].body.messages.at(-1).content, /Why I restart projects/);
  }, { margot: { token: 'tok', fetchImpl: gw.fetchImpl } });
});

test('bad tasks and gateway failures are clear errors', async () => {
  await withApp(async (api) => {
    assert.equal((await api('POST', '/api/margot/suggest', { task: 'post-it', text: 'x' })).status, 400);
    assert.equal((await api('POST', '/api/margot/suggest', { task: 'shorten', text: '' })).status, 400);
    const res = await api('POST', '/api/margot/suggest', { task: 'shorten', text: 'x', channel: 'threads' });
    assert.equal(res.status, 502);
    assert.match(res.json.error, /Margot didn't answer/);
  }, { margot: { token: 'tok', fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }) } });
});

test('posts made from Margot\'s text are labelled, and still need Bianca\'s approve', async () => {
  await withApp(async (api) => {
    await api('POST', '/api/weeks', { weekOf: '2027-01-04', pillar: 'x' });
    const [cut] = (await api('POST', '/api/posts', { weekOf: '2027-01-04', text: 'From Margot', channels: ['threads'], action: 'draft', draftedBy: 'margot' })).json;
    assert.equal(cut.draftedBy, 'margot');
    assert.equal(cut.status, 'draft');
  }, { margot: { token: '' } });
});

test('the New post window has Ask Margot', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="ask-margot"/);
  assert.match(html, /data-task="shorten"/);
  assert.match(html, /data-task="hooks"/);
  assert.match(html, /id="margot-suggestion"/);
});
