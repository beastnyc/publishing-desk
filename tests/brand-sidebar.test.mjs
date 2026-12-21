import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { brandGroups, focusSet, composerChecks, channelLabel } from '../public/route.js';
import { insightsFor } from '../insights.js';

const brands = [{ id: 'b1', name: 'Bianca East', kind: 'personal' }, { id: 'b2', name: 'My Hyperfix', kind: 'project' }, { id: 'b3', name: 'Black Ramen Studio', kind: 'project' }];
const dest = (id, platform, extra = {}) => ({ id, name: id, platform, brandId: null, handle: null, active: true, weekly: platform !== 'site', ...extra });
const destinations = [
  dest('instagram', 'instagram'), dest('threads', 'threads'),
  dest('instagram-myhyperfix', 'instagram', { name: 'Instagram', handle: '@myhyperfix', brandId: 'b2', weekly: false }),
  dest('myhyperfix', 'site', { brandId: 'b2' }),
  dest('manyfold', 'site'), dest('cherry-sauce', 'site'),
  dest('old', 'threads', { active: false, brandId: 'b2' }),
];
const cuts = [
  { id: 'a', platform: 'threads', status: 'approved', scheduledAt: '2027-01-08T15:00:00Z' },
  { id: 'b', platform: 'threads', status: 'draft' },
  { id: 'c', platform: 'instagram-myhyperfix', status: 'approved', scheduledAt: '2027-01-09T15:00:00Z' },
  { id: 'd', platform: 'manyfold', status: 'draft' },
];

test('sidebar groups: personal brand first holding your own channels, then each brand, then other sites with posts', () => {
  const g = brandGroups(destinations, brands, cuts);
  assert.deepEqual(g.map((x) => [x.id, x.name, x.initial, x.scheduled, x.channels.map((c) => [c.id, c.platform, c.label, c.scheduled])]), [
    ['b1', 'Bianca East', 'B', 1, [['instagram', 'instagram', 'instagram', 0], ['threads', 'threads', 'threads', 1]]],
    ['b2', 'My Hyperfix', 'M', 1, [['instagram-myhyperfix', 'instagram', '@myhyperfix', 1], ['myhyperfix', 'site', 'myhyperfix', 0]]],
    ['b3', 'Black Ramen Studio', 'B', 0, []],
    [null, 'Other sites', '·', 0, [['manyfold', 'site', 'manyfold', 0]]],
  ]);
});

test('no brands from PR Desk yet: your own channels still show, as "Your channels"', () => {
  const g = brandGroups(destinations, [], cuts);
  assert.equal(g[0].name, 'Your channels');
  assert.deepEqual(g[0].channels.map((c) => c.id), ['instagram', 'threads']);
  assert.ok(g.some((x) => x.channels.some((c) => c.id === 'instagram-myhyperfix')), 'a channel whose brand is unknown is not lost');
});

test('focus: a brand means its channels, a channel means itself, nothing means everything', () => {
  const g = brandGroups(destinations, brands, cuts);
  assert.deepEqual([...focusSet(g, 'brand:b2')].sort(), ['instagram-myhyperfix', 'myhyperfix']);
  assert.deepEqual([...focusSet(g, 'channel:threads')], ['threads']);
  assert.equal(focusSet(g, ''), null);
  assert.equal(focusSet(g, 'brand:gone'), null);
});

test('a brand channel gets its platform limit and a label with its handle', () => {
  const kind = (id) => destinations.find((d) => d.id === id)?.platform ?? id;
  const [c] = composerChecks('x'.repeat(2300), ['instagram-myhyperfix'], kind);
  assert.equal(c.limit, 2200);
  assert.equal(c.over, true);
  assert.equal(channelLabel(destinations[2]), 'Instagram · @myhyperfix');
  assert.equal(channelLabel(destinations[0]), 'instagram');
});

test('insights can be narrowed to a set of channels', () => {
  const data = { weeks: [{ weekOf: '2027-01-04' }], cuts: [
    { id: 'a', weekOf: '2027-01-04', platform: 'threads', status: 'posted' },
    { id: 'c', weekOf: '2027-01-04', platform: 'instagram-myhyperfix', status: 'posted' },
  ] };
  const r = insightsFor(data, new Date('2027-01-06T15:00:00Z'), new Set(['instagram-myhyperfix']));
  assert.equal(r.totals.published, 1);
  assert.deepEqual(r.channels.map((c) => c.channel), ['instagram-myhyperfix']);
  assert.equal(r.weeks[0].planned, 1);
});

test('the sidebar heading says Brands', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<p class="grp">Brands<\/p>\s*<nav id="channel-list"/);
});
