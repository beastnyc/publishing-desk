import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (f) => readFile(new URL(`../public/${f}`, import.meta.url), 'utf8');

test('the add-to-week picker says what it does', async () => {
  const html = await read('index.html');
  assert.match(html, /<form id="add-site"[^>]*>\s*<label>Also post this week to… <select name="destination">/);
  assert.doesNotMatch(html, /Add a site to this week/);
});

test('the picker leaves out channels the week already has, even while a brand is focused', async () => {
  const js = await read('app.js');
  const fn = js.match(/function renderAddSite\(\) \{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(fn, /board\.allCuts\.map\(\(c\) => c\.platform\)/);
});
