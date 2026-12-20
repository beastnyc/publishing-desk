import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../public/style.css', import.meta.url), 'utf8');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

test('the Desk uses Mochi\'s look: cream page, white cards, plum ink, pink and lavender', () => {
  for (const token of ['--bg: #fff7f1', '--surface: #ffffff', '--ink: #2b2733', '--line: #f0e4dc',
    '--me: #3d3a4b', '--mochi: #ffe1e6', '--mochi-strong: #f08ca0', '--margot: #ebe5ff', '--margot-strong: #8f7ae6']) {
    assert.ok(css.includes(token), `missing ${token}`);
  }
});

test('system font like Mochi, no web fonts to load', () => {
  assert.match(css, /font: 16px\/1\.4 -apple-system/);
  assert.doesNotMatch(css, /Dela Gothic|Source Serif|@import|url\(/);
});

test('follows the Mac\'s dark mode like Mochi does', () => {
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(html, /<meta name="color-scheme" content="light dark">/);
  assert.match(html, /<meta name="theme-color" content="#fff7f1"/);
});

test('hidden things stay hidden whatever the styles say', () => {
  assert.match(css, /\[hidden\] \{ display: none !important; \}/);
});
