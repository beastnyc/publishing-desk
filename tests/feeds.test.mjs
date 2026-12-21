import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';
import { createStore } from '../store.js';
import { parseFeed, isPrivateAddress, feedUrlFor } from '../feeds.js';

const RSS = `<?xml version="1.0"?><rss><channel><title>Sam's notes</title>
<item><title>Why I &amp; my notebook broke up</title><link>https://sam.example/notebook</link><pubDate>Mon, 04 Jan 2027 10:00:00 GMT</pubDate><description><![CDATA[<p>Long story <b>short</b>.</p>]]></description></item>
<item><title>Second</title><link>https://sam.example/second</link><pubDate>Sun, 03 Jan 2027 10:00:00 GMT</pubDate></item>
</channel></rss>`;
const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Atom one</title>
<entry><title type="html">Hello &lt;world&gt;</title><link rel="alternate" href="https://a.example/1"/><updated>2027-01-05T09:00:00Z</updated><summary>Sum</summary></entry></feed>`;

test('reads RSS and Atom: title, link, date, short plain-text summary', () => {
  const r = parseFeed(RSS);
  assert.equal(r.title, "Sam's notes");
  assert.deepEqual(r.items[0], { title: 'Why I & my notebook broke up', link: 'https://sam.example/notebook', date: '2027-01-04T10:00:00.000Z', summary: 'Long story short.' });
  assert.equal(r.items.length, 2);
  const a = parseFeed(ATOM);
  assert.deepEqual(a.items[0], { title: 'Hello <world>', link: 'https://a.example/1', date: '2027-01-05T09:00:00.000Z', summary: 'Sum' });
});

test('links that are not https are dropped from items', () => {
  const r = parseFeed('<rss><channel><item><title>x</title><link>javascript:alert(1)</link></item></channel></rss>');
  assert.equal(r.items[0].link, null);
});

test('private and loopback addresses are refused', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.5', '172.16.0.1', '169.254.1.1', '100.64.0.1', '::1', 'fd00::1', '0.0.0.0']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['93.184.216.34', '2606:4700::1']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('a Bluesky profile becomes its RSS feed; other pages are used as given', () => {
  assert.equal(feedUrlFor('https://bsky.app/profile/someone.bsky.social'), 'https://bsky.app/profile/someone.bsky.social/rss');
  assert.equal(feedUrlFor('https://sam.example/feed.xml'), 'https://sam.example/feed.xml');
  assert.throws(() => feedUrlFor('http://sam.example/feed'), /https/);
  assert.throws(() => feedUrlFor('https://www.instagram.com/someone/'), /Instagram/);
});

async function withApp(fn, { fetchImpl, lookup } = {}) {
  const store = createStore({ dir: await mkdtemp(path.join(tmpdir(), 'pd-feeds-')) });
  const server = createServer({ store, now: () => new Date('2027-01-06T15:00:00Z'), adapters: {}, feedFetch: fetchImpl, feedLookup: lookup });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try { await fn(api); } finally { await new Promise((r) => server.close(r)); }
}

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const fakeFetch = async (url) => ({ ok: true, status: 200, url, headers: new Headers({ 'content-type': 'application/rss+xml' }), text: async () => RSS });

test('add a feed, read its latest items, save one as an idea with its source', async () => {
  await withApp(async (api) => {
    const f = await api('POST', '/api/feeds', { name: 'Sam', url: 'https://sam.example/feed.xml' });
    assert.equal(f.status, 201);
    const items = await api('GET', `/api/feeds/${f.json.id}/items`);
    assert.equal(items.status, 200);
    assert.equal(items.json.items[0].title, 'Why I & my notebook broke up');
    const saved = await api('POST', `/api/feeds/${f.json.id}/save`, { title: items.json.items[0].title, link: items.json.items[0].link });
    assert.equal(saved.status, 201);
    assert.equal(saved.json.status, 'kept');
    assert.equal(saved.json.source.label, 'Sam');
    assert.equal(saved.json.source.url, 'https://sam.example/notebook');
    assert.match(saved.json.text, /notebook broke up/);
    assert.equal((await api('DELETE', `/api/feeds/${f.json.id}`)).status, 200);
    assert.deepEqual((await api('GET', '/api/feeds')).json, []);
  }, { fetchImpl: fakeFetch, lookup: publicLookup });
});

test('a feed on a private address is refused before fetching', async () => {
  let fetched = false;
  await withApp(async (api) => {
    const f = await api('POST', '/api/feeds', { name: 'Local', url: 'https://router.example/feed' });
    const items = await api('GET', `/api/feeds/${f.json.id}/items`);
    assert.equal(items.status, 400);
    assert.match(items.json.error, /private/);
    assert.equal(fetched, false);
  }, { fetchImpl: async () => { fetched = true; return fakeFetch(); }, lookup: async () => [{ address: '192.168.1.1', family: 4 }] });
});

test('Create has a Feeds tab', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /data-create="feeds"/);
  assert.match(html, /id="feed-list"/);
  assert.match(html, /<form id="new-feed"/);
});

test('posts with no title (Bluesky RSS) use the start of their text as the title', () => {
  const r = parseFeed('<rss><channel><item><link>https://bsky.app/profile/x/post/1</link><description>Shipping a tiny thing today. It took three weeks of evenings and one very patient cat, and I learned a lot about patience along the way.</description></item></channel></rss>');
  assert.equal(r.items[0].title, 'Shipping a tiny thing today. It took three weeks of evenings and one very patient cat, and I…');
  assert.ok(r.items[0].title.length <= 101);
});
