import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { substackEditorUrl } from '../public/route.js';

test('the Substack button opens a new post in your publication’s editor', () => {
  assert.equal(substackEditorUrl('https://biancaeast.substack.com/'), 'https://biancaeast.substack.com/publish/post?type=newsletter');
  assert.equal(substackEditorUrl('https://biancaeast.substack.com/p/some-post'), 'https://biancaeast.substack.com/publish/post?type=newsletter');
  assert.equal(substackEditorUrl('https://letters.example.com'), 'https://letters.example.com/publish/post?type=newsletter', 'custom domains work too');
});

test('without a usable https link there is no button', () => {
  assert.equal(substackEditorUrl(''), null);
  assert.equal(substackEditorUrl(undefined), null);
  assert.equal(substackEditorUrl('javascript:alert(1)'), null);
  assert.equal(substackEditorUrl('http://biancaeast.substack.com'), null);
});

test('approved Substack posts get "Copy and open Substack" on the post screen', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /Copy and open Substack/);
  assert.match(app, /substackEditorUrl\(/);
  assert.match(app, /noopener/);
});
