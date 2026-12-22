import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (f) => readFile(new URL(`../public/${f}`, import.meta.url), 'utf8');

test('a toast says when something saved, and errors stay in view wherever you scrolled', async () => {
  const html = await read('index.html');
  assert.match(html, /<p id="toast" role="status" aria-live="polite" hidden><\/p>/);
  const css = await read('style.css');
  assert.match(css, /#error \{[^}]*position: sticky/);
  assert.match(css, /#toast \{[^}]*position: fixed/);
});

test('Connect accounts reports its result right under the button', async () => {
  const html = await read('index.html');
  assert.match(html, /<form id="connect-bluesky"[\s\S]*<p id="connect-status" role="status"[^>]*><\/p>[\s\S]*<\/form>/);
  const js = await read('app.js');
  assert.match(js, /Connected as @/);
  assert.match(js, /Not saved: /);
});

test('every Settings save says so', async () => {
  const js = await read('app.js');
  for (const fn of ['async function editSite', "$('new-site').addEventListener", "$('new-channel').addEventListener", 'const save = async']) {
    const start = js.indexOf(fn);
    assert.ok(start >= 0, fn);
    assert.match(js.slice(start, start + 1200), /notify\(/, `${fn} confirms`);
  }
});

test('pages are never served stale after an update', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = (await import('node:path')).default;
  const { createServer } = await import('../server.js');
  const { createStore } = await import('../store.js');
  const server = createServer({ store: createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-cache-')) }), adapters: {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    for (const p of ['/', '/app.js', '/route.js', '/style.css']) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${p}`);
      assert.equal(res.headers.get('cache-control'), 'no-cache', p);
    }
  } finally { await new Promise((r) => server.close(r)); }
});

test('Home and the sidebar lead straight to Connect accounts', async () => {
  const html = await read('index.html');
  assert.match(html, /<h2 id="connect-accounts">Connect accounts<\/h2>/);
  assert.match(html, /<div id="home-comments"[\s\S]*<a class="btn" href="#sites\/accounts">Connect accounts<\/a>/);
  assert.match(html, /<a href="#sites\/accounts" data-view="sites"[^>]*>[\s\S]*?Connect accounts<\/a>/);
});
