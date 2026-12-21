import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../public/style.css', import.meta.url), 'utf8');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

test('dark, quiet look: near-black page, soft panels, lavender as the one accent', () => {
  for (const token of ['--bg: #161618', '--panel: #1d1d20', '--card: #222226', '--line: #2c2c31',
    '--ink: #ececef', '--muted: #8d8d96', '--accent: #b9a8ff', '--accent-bg: #2a2540']) {
    assert.ok(css.includes(token), `missing ${token}`);
  }
  assert.doesNotMatch(css, /#fff7f1/, 'the cream background is gone');
});

test('system font, no web fonts to load', () => {
  assert.match(css, /font: 14px\/1\.45 -apple-system/);
  assert.doesNotMatch(css, /Dela Gothic|Source Serif|@import|url\(/);
});

test('always dark, and the browser chrome matches', () => {
  assert.match(html, /<meta name="color-scheme" content="dark">/);
  assert.match(html, /<meta name="theme-color" content="#161618">/);
});

test('icons are small line drawings, channels are small colored dots', () => {
  assert.match(html, /<svg id="icons" hidden>/);
  for (const icon of ['publish', 'create', 'insights', 'settings', 'plus']) assert.match(html, new RegExp(`<symbol id="i-${icon}"`), `missing icon ${icon}`);
  assert.match(css, /svg\.i \{[^}]*width: 16px[^}]*stroke-width: 1\.6/);
  for (const p of ['instagram', 'threads', 'bluesky', 'tiktok', 'substack', 'github']) assert.match(css, new RegExp(`\\.dot\\.${p} \\{`), `missing dot for ${p}`);
});

test('hidden things stay hidden whatever the styles say', () => {
  assert.match(css, /\[hidden\] \{ display: none !important; \}/);
});
