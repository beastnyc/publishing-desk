import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from '../server.js';
import { parseRoute, weekHref, weekSummary } from '../public/route.js';

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');

test('sidebar: Publish, Create, Insights, then channels, Settings at the bottom', () => {
  assert.match(html, /<aside id="sidebar"/);
  const links = [['week', 'Publish', 'publish'], ['ideas', 'Create', 'create'], ['check', 'Insights', 'insights'], ['sites', 'Settings', 'settings']];
  for (const [view, label, icon] of links) {
    assert.match(html, new RegExp(`<a href="#${view}"[^>]*data-view="${view}"[^>]*><svg class="i"><use href="#i-${icon}"/></svg>${label}`), `missing ${label} link`);
    assert.match(html, new RegExp(`<section id="view-${view}"[^>]*data-view="${view}"`), `missing ${view} screen`);
  }
  assert.ok(html.indexOf('>Publish') < html.indexOf('>Create') && html.indexOf('>Create') < html.indexOf('>Insights'), 'Publish, Create, Insights in that order');
  assert.ok(html.indexOf('id="channel-list"') < html.indexOf('>Settings'), 'Settings sits below the channels');
  assert.match(html, /<section id="view-cut"[^>]*data-view="cut"/);
  assert.match(html, /<nav id="channel-list"/, 'channels listed in the sidebar');
  assert.match(html, /<a id="new-post"[^>]*class="btn primary"/, 'a New post button in the page header');
});

test('nothing is hidden in folds any more', () => {
  assert.doesNotMatch(html, /<details/);
});

test('routes: one screen at a time, week remembered separately', () => {
  assert.deepEqual(parseRoute(''), { view: 'home', week: null, cutId: null }, 'Home opens first');
  assert.deepEqual(parseRoute('#week'), { view: 'week', week: null, cutId: null });
  assert.deepEqual(parseRoute('#week/2026-12-14'), { view: 'week', week: '2026-12-14', cutId: null });
  assert.deepEqual(parseRoute('#2026-12-14'), { view: 'week', week: '2026-12-14', cutId: null }, 'old links still work');
  assert.deepEqual(parseRoute('#ideas'), { view: 'ideas', week: null, cutId: null });
  assert.deepEqual(parseRoute('#check'), { view: 'check', week: null, cutId: null });
  assert.deepEqual(parseRoute('#sites'), { view: 'sites', week: null, cutId: null });
  assert.deepEqual(parseRoute('#cut/abc-123'), { view: 'cut', week: null, cutId: 'abc-123' });
  assert.deepEqual(parseRoute('#nonsense'), { view: 'home', week: null, cutId: null });
  assert.equal(weekHref('2026-12-21'), '#week/2026-12-21');
});

test('week summary line counts approved and posted', () => {
  const cuts = [{ status: 'posted' }, { status: 'approved' }, { status: 'draft' }, { status: 'skipped' }];
  assert.deepEqual(weekSummary(cuts), { text: '2 of 3 approved · 1 posted · 1 skipped', done: 2, total: 3 });
  assert.deepEqual(weekSummary([]), { text: 'No platforms yet', done: 0, total: 0 });
});

test('route.js is served to the browser', async () => {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/route.js`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /javascript/);
    assert.match(await res.text(), /export function parseRoute/);
  } finally { await new Promise((r) => server.close(r)); }
});

test('this week is grouped by where each piece stands, so it is clear what is published', async () => {
  const { groupCuts, preview } = await import('../public/route.js');
  const cuts = [
    { id: 'a', status: 'draft', text: '' },
    { id: 'b', status: 'posted', text: 'x', postedUrl: 'https://example.com/p' },
    { id: 'c', status: 'approved', text: 'y' },
    { id: 'd', status: 'draft', text: 'z' },
    { id: 'e', status: 'skipped', text: '' },
  ];
  const groups = groupCuts(cuts);
  assert.deepEqual(groups.map((g) => [g.key, g.label, g.cuts.map((c) => c.id)]), [
    ['draft', 'Needs writing or your yes', ['a', 'd']],
    ['approved', 'Approved, ready to post', ['c']],
    ['posted', 'Published', ['b']],
    ['skipped', 'Skipped this week', ['e']],
  ]);
  assert.deepEqual(groupCuts([{ id: 'x', status: 'posted', text: '' }]).map((g) => g.key), ['posted'], 'empty groups are left out');
  assert.equal(preview(''), 'Nothing written yet');
  assert.equal(preview('  First line\nsecond'), 'First line');
  assert.equal(preview('a'.repeat(130)), 'a'.repeat(100) + '…');
});
