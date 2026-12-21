import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expandDays, publishList } from '../public/route.js';

const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');

test('day choices for adding a posting time, like Buffer', () => {
  assert.deepEqual(expandDays('every'), ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
  assert.deepEqual(expandDays('weekdays'), ['mon', 'tue', 'wed', 'thu', 'fri']);
  assert.deepEqual(expandDays('weekends'), ['sun', 'sat']);
  assert.deepEqual(expandDays('wed'), ['wed']);
  assert.deepEqual(expandDays('someday'), []);
});

test('the Publish list groups slots and scheduled posts by day, in time order', () => {
  const slots = {
    threads: [{ at: '2027-01-06T23:30:00.000Z', cutId: 'c1' }, { at: '2027-01-08T17:00:00.000Z' }],
    instagram: [{ at: '2027-01-06T14:00:00.000Z' }],
  };
  const cuts = [
    { id: 'c1', platform: 'threads', scheduledAt: '2027-01-06T23:30:00.000Z', status: 'approved' },
    // Scheduled by hand, off the posting times: still shows.
    { id: 'c2', platform: 'bluesky', scheduledAt: '2027-01-08T15:15:00.000Z', status: 'approved' },
    { id: 'c3', platform: 'bluesky', scheduledAt: null, status: 'approved' },
  ];
  const days = publishList(slots, cuts, new Date('2027-01-06T13:00:00Z'));
  assert.deepEqual(days.map((d) => d.label), ['Today', 'Friday, January 8']);
  assert.deepEqual(days[0].items.map((i) => [i.time, i.channel, i.cut?.id ?? null]), [
    ['9:00 AM', 'instagram', null],
    ['6:30 PM', 'threads', 'c1'],
  ]);
  assert.deepEqual(days[1].items.map((i) => [i.time, i.channel, i.cut?.id ?? null]), [
    ['10:15 AM', 'bluesky', 'c2'],
    ['12:00 PM', 'threads', null],
  ]);
});

test('Publish has a List view, Settings has posting times, posts have Add to queue', () => {
  assert.match(html, /data-mode="list"[^>]*>List</);
  assert.match(html, /<section id="view-sites"[\s\S]*id="posting-times"/);
  assert.match(app, /Add to queue/);
  assert.match(app, /\/queue`/);
});
