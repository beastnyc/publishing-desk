import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (f) => readFile(new URL(`../public/${f}`, import.meta.url), 'utf8');

test('Settings has a Channels section to add a channel to a brand', async () => {
  const html = await read('index.html');
  assert.match(html, /<section id="view-sites"[\s\S]*<h2>Channels<\/h2>[\s\S]*id="brand-channels"/);
  const form = html.match(/<form id="new-channel"[^>]*>[\s\S]*?<\/form>/)?.[0] ?? '';
  for (const field of ['brandId', 'platform', 'handle']) assert.match(form, new RegExp(`name="${field}"`), field);
  for (const p of ['instagram', 'threads', 'bluesky', 'tiktok', 'substack', 'github']) assert.match(form, new RegExp(`value="${p}"`), p);
});

test('a focused screen never loses edits: every change to posts goes through putCuts', async () => {
  const js = await read('app.js');
  const direct = js.split('\n').filter((l) => /board\.cuts\s*=|board\.cuts\.push/.test(l) && !/function setBoard|next\.cuts/.test(l));
  assert.deepEqual(direct, []);
  assert.match(js, /function putCuts\(/);
});
