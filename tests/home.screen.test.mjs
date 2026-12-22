import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseRoute, weekStreak, postingGoal, upNext } from '../public/route.js';

test('Home is the first screen: empty address and #home', () => {
  assert.equal(parseRoute('').view, 'home');
  assert.equal(parseRoute('#home').view, 'home');
  assert.equal(parseRoute('#week').view, 'week');
});

test('week streak: weeks in a row with something published; this week counts once it has a post', () => {
  const weeks = [
    { weekOf: '2027-01-18', published: 0 },
    { weekOf: '2027-01-11', published: 2 },
    { weekOf: '2027-01-04', published: 1 },
    { weekOf: '2026-12-21', published: 3 }, // gap: Dec 28 missing, so the streak stops
  ];
  assert.equal(weekStreak(weeks, '2027-01-18'), 2);
  assert.equal(weekStreak([{ weekOf: '2027-01-18', published: 1 }, ...weeks.slice(1)], '2027-01-18'), 3);
  assert.equal(weekStreak([{ weekOf: '2027-01-04', published: 1 }], '2027-01-18'), 0);
  assert.equal(weekStreak([], '2027-01-18'), 0);
});

test('posting goal: scheduled or published, out of everything planned this week (skipped left out)', () => {
  const cuts = [
    { status: 'posted' }, { status: 'approved', scheduledAt: '2027-01-20T15:00:00Z' },
    { status: 'approved' }, { status: 'draft' }, { status: 'skipped' },
  ];
  assert.deepEqual(postingGoal(cuts), { done: 2, total: 4, pct: 50 });
  assert.deepEqual(postingGoal([]), { done: 0, total: 0, pct: 0 });
});

test('up next: the next three days that have posting times, open ones marked to create', () => {
  const days = [
    { label: 'Today', items: [{ at: '1', channel: 'threads', cut: null, time: '9:00 AM' }] },
    { label: 'Tomorrow', items: [{ at: '2', channel: 'bluesky', cut: { id: 'c' }, time: '12:00 PM' }] },
    { label: 'Thursday, December 24', items: [] },
    { label: 'Friday, December 25', items: [{ at: '3', channel: 'instagram', cut: null, time: '6:30 PM' }] },
    { label: 'Saturday, December 26', items: [{ at: '4', channel: 'instagram', cut: null, time: '6:30 PM' }] },
  ];
  const r = upNext(days);
  assert.deepEqual(r.map((d) => d.label), ['Today', 'Tomorrow', 'Friday, December 25']);
  assert.deepEqual(r[0].items.map((i) => i.open), [true]);
  assert.deepEqual(r[1].items.map((i) => i.open), [false]);
});

test('Home screen: stats, Up next beside Comments, Templates with View all, then Get ahead and ideas; Home first in the sidebar', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<section id="view-home" data-view="home"[\s\S]*id="home-stats"[\s\S]*id="up-next"[\s\S]*id="home-comments"[\s\S]*id="home-templates"[\s\S]*id="home-ahead"[\s\S]*id="home-ideas"/);
  assert.match(html, /No comments to show yet/);
  assert.match(html, /<a href="#ideas\/templates"[^>]*>View all/);
  assert.match(html, /<nav class="views" aria-label="Areas">\s*<a href="#home" data-view="home">/);
});
