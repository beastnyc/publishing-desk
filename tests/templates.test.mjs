import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { blanksIn } from '../public/route.js';

async function withApp(fn) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-tpl-')) });
  const server = createServer({ store, now: () => new Date('2027-01-06T15:00:00Z'), adapters: {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try { await fn(api); } finally { await new Promise((r) => server.close(r)); }
}

test('starter templates come built in, each with blanks to fill', async () => {
  await withApp(async (api) => {
    const res = await api('GET', '/api/templates');
    assert.equal(res.status, 200);
    assert.ok(res.json.length >= 8);
    for (const t of res.json) {
      assert.equal(t.builtin, true);
      assert.ok(t.name && t.category && t.body);
      assert.ok(blanksIn(t.body).length >= 1, `${t.name} has no [blanks]`);
    }
  });
});

test('Bianca can save her own template and delete it; built-ins can\'t be deleted', async () => {
  await withApp(async (api) => {
    const made = await api('POST', '/api/templates', { name: 'Studio Sunday', category: 'Behind the scenes', body: 'This Sunday at the desk: [what]' });
    assert.equal(made.status, 201);
    assert.equal(made.json.builtin, false);
    assert.ok((await api('GET', '/api/templates')).json.some((t) => t.id === made.json.id));
    assert.equal((await api('DELETE', `/api/templates/${made.json.id}`)).status, 200);
    assert.ok(!(await api('GET', '/api/templates')).json.some((t) => t.id === made.json.id));
    const builtin = (await api('GET', '/api/templates')).json[0];
    assert.equal((await api('DELETE', `/api/templates/${builtin.id}`)).status, 409);
    assert.equal((await api('POST', '/api/templates', { name: '', body: 'x' })).status, 400);
    assert.equal((await api('POST', '/api/templates', { name: 'x', body: '' })).status, 400);
  });
});

test('blanks are the [bracketed] parts, in order, without repeats', () => {
  assert.deepEqual(blanksIn('Three [thing]s I learned from [project]. The best [thing]: [why]'), ['thing', 'project', 'why']);
  assert.deepEqual(blanksIn('No blanks'), []);
});

test('Create has Ideas and Templates tabs, and a template opens the New post window', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(html, /data-create="ideas"/);
  assert.match(html, /data-create="templates"/);
  assert.match(html, /id="template-grid"/);
  assert.match(app, /Use template/);
  assert.match(app, /blanksIn\(text\)/, 'approve waits until the [blanks] are filled');
});
