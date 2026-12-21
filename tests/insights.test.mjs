import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { insightsFor } from '../insights.js';

const data = {
  weeks: [
    { weekOf: '2026-12-21', anchorShipped: true },
    { weekOf: '2026-12-28', anchorShipped: false },
    { weekOf: '2027-01-04', anchorShipped: false },
  ],
  cuts: [
    { id: 'a', weekOf: '2026-12-21', platform: 'threads', status: 'posted', postedAt: '2026-12-22T15:00:00Z', publishedBy: 'desk', draftedBy: 'bianca' },
    { id: 'b', weekOf: '2026-12-21', platform: 'bluesky', status: 'posted', postedAt: '2026-12-23T15:00:00Z', draftedBy: 'margot' },
    { id: 'c', weekOf: '2026-12-21', platform: 'instagram', status: 'skipped' },
    { id: 'd', weekOf: '2026-12-28', platform: 'threads', status: 'approved', scheduledAt: '2027-01-08T15:00:00Z' },
    { id: 'e', weekOf: '2026-12-28', platform: 'tiktok', status: 'draft' },
    { id: 'f', weekOf: '2027-01-04', platform: 'threads', status: 'approved', publishError: 'Threads refused' },
  ],
  checks: [{ weekOf: '2026-12-21', bestCutId: 'a' }],
  ideas: [{ status: 'used' }, { status: 'new' }, { status: 'used' }, { status: 'dismissed' }],
};

test('totals: published, scheduled, waiting on you, failed, Margot drafts, ideas used', () => {
  const r = insightsFor(data, new Date('2027-01-06T15:00:00Z'));
  assert.deepEqual(r.totals, { published: 2, byDesk: 1, scheduled: 1, waiting: 1, failed: 1, margotDrafts: 1, ideasUsed: 2, anchorsShipped: 1 });
});

test('weeks: newest first, with planned (not skipped), approved, published, anchor and best post', () => {
  const r = insightsFor(data, new Date('2027-01-06T15:00:00Z'));
  assert.deepEqual(r.weeks.map((w) => [w.weekOf, w.planned, w.published, w.anchorShipped, w.best]), [
    ['2027-01-04', 1, 0, false, null],
    ['2026-12-28', 2, 0, false, null],
    ['2026-12-21', 2, 2, true, 'threads'],
  ]);
});

test('channels: published per channel, busiest first, only channels with posts', () => {
  const r = insightsFor(data, new Date('2027-01-06T15:00:00Z'));
  assert.deepEqual(r.channels, [{ channel: 'bluesky', published: 1, best: 0 }, { channel: 'threads', published: 1, best: 1 }]);
});

test('Insights is its own screen with stats, and the Friday check sits in it', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<section id="view-check"[\s\S]*id="insight-stats"[\s\S]*id="check-form"/);
  assert.match(html, /id="insight-weeks"/);
});
