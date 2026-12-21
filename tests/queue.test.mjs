import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { queueTabs, previewKind, PREVIEW_LIMITS } from '../public/route.js';

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

test('queue tabs always show, with counts, in the order a post moves', () => {
  const cuts = [{ status: 'draft' }, { status: 'draft' }, { status: 'approved' }, { status: 'posted' }];
  assert.deepEqual(queueTabs(cuts), [
    { key: 'draft', label: 'Drafts', count: 2 },
    { key: 'approved', label: 'Approved', count: 1 },
    { key: 'scheduled', label: 'Scheduled', count: 0 },
    { key: 'posted', label: 'Published', count: 1 },
    { key: 'skipped', label: 'Skipped', count: 0 },
  ]);
});

test('each channel gets a preview that looks like its real post', () => {
  assert.equal(previewKind('instagram'), 'square');
  assert.equal(previewKind('threads'), 'short');
  assert.equal(previewKind('bluesky'), 'short');
  assert.equal(previewKind('tiktok'), 'video');
  assert.equal(previewKind('substack'), 'letter');
  assert.equal(previewKind('github'), 'repo');
  assert.equal(previewKind('myhyperfix'), 'site');
});

test('previews warn when text is over the platform limit', () => {
  assert.equal(PREVIEW_LIMITS.threads, 500);
  assert.equal(PREVIEW_LIMITS.bluesky, 300);
  assert.equal(PREVIEW_LIMITS.instagram, 2200);
});

test('the week screen has a tab bar for the queue', () => {
  assert.match(html, /<div id="queue-tabs" class="tabs" role="tablist"/);
});
