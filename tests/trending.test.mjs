import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { trending, matchPillar } from '../scout/trending.mjs';

async function fake(routes) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    const route = routes.find(([prefix]) => req.url.startsWith(prefix));
    res.setHeader('content-type', 'application/json');
    if (!route) { res.statusCode = 404; return res.end('{}'); }
    res.statusCode = route[2] ?? 200;
    res.end(JSON.stringify(route[1]));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise((r) => server.close(r)) };
}

const TODAY = '2027-01-06';

test('matchPillar finds the pillar a topic belongs to, or nothing', () => {
  assert.equal(matchPillar('Why everyone is building a personal website again'), 'Taking back the web');
  assert.equal(matchPillar('Multipotentialite career paths'), 'The generalist problem');
  assert.equal(matchPillar('New picture book awards'), 'Making stories');
  assert.equal(matchPillar('Build in public: my side project'), 'Building in the open');
  assert.equal(matchPillar('Super Bowl halftime show'), null);
  assert.equal(matchPillar('Paint drying'), null); // "ai" inside a word must not match
});

test('every Bluesky topic comes through for Margot to judge, with a keyword guess at the pillar', async () => {
  const bsky = await fake([['/xrpc/app.bsky.unspecced.getTrendingTopics', {
    topics: [
      { topic: 'NFL', displayName: 'NFL', link: '/profile/trending.bsky.app/feed/nfl' },
      { topic: 'IndieWeb', displayName: 'IndieWeb', link: '/profile/trending.bsky.app/feed/indieweb' },
    ],
    suggested: [],
  }]]);
  try {
    const { topics, problems } = await trending({ today: TODAY, blueskyUrl: bsky.url });
    assert.deepEqual(problems, []);
    assert.equal(topics.length, 2, 'no keyword filter: Margot sees them all');
    // Keyword guesses come first, so the likely fits are on top.
    const [t, other] = topics;
    assert.equal(t.kind, 'trending');
    assert.equal(t.text, 'IndieWeb');
    assert.equal(t.pillar, 'Taking back the web');
    assert.equal(t.source.label, 'Bluesky trending');
    assert.equal(t.source.url, 'https://bsky.app/profile/trending.bsky.app/feed/indieweb');
    assert.equal(t.source.private, false);
    assert.equal(t.dedupeKey, `trend:bluesky:indieweb:${TODAY}`);
    assert.equal(other.text, 'NFL');
    assert.equal(other.pillar, '', 'no guess: Margot picks the pillar if it fits at all');
  } finally { await bsky.close(); }
});

test('Threads trending is used only with a token, for the US, shown as Meta sends it', async () => {
  const threads = await fake([['/trending_topics', {
    trends: [
      { title: 'Personal websites are back', description: 'People are leaving feeds for their own sites', trend_id: '111' },
      { title: 'Snow day', description: 'Storm hits the east coast', trend_id: '222' },
    ],
  }]]);
  try {
    const none = await trending({ today: TODAY, threadsUrl: threads.url });
    assert.equal(none.topics.length, 0);
    assert.equal(threads.seen.length, 0, 'no token, no call');
    const { topics } = await trending({ today: TODAY, threadsUrl: threads.url, threadsToken: 'TH|1|secret' });
    assert.match(threads.seen[0], /country_code=US/);
    assert.match(threads.seen[0], /access_token=TH%7C1%7Csecret/);
    assert.equal(topics.length, 2);
    assert.equal(topics[1].pillar, '');
    assert.equal(topics[0].text, 'Personal websites are back: People are leaving feeds for their own sites');
    assert.equal(topics[0].source.label, 'Threads trending (US)');
    assert.equal(topics[0].dedupeKey, `trend:threads:111:${TODAY}`);
  } finally { await threads.close(); }
});

test('a trending source that fails is reported and the other still comes through', async () => {
  const bsky = await fake([['/xrpc/', { error: 'down' }, 500]]);
  const threads = await fake([['/trending_topics', { trends: [{ title: 'Generalists win', description: '', trend_id: '9' }] }]]);
  try {
    const { topics, problems } = await trending({ today: TODAY, blueskyUrl: bsky.url, threadsUrl: threads.url, threadsToken: 't' });
    assert.deepEqual(topics.map((t) => t.text), ['Generalists win']);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /Bluesky/);
  } finally { await bsky.close(); await threads.close(); }
});

test('more than 3 topics come through; Margot picks at most 3 and the desk caps the day at 3', async () => {
  const bsky = await fake([['/xrpc/', { topics: ['Indie web', 'Personal websites', 'RSS readers', 'Blogging', 'Snow'].map((t) => ({ topic: t, link: '/x' })) }]]);
  try {
    const { topics, pick } = await trending({ today: TODAY, blueskyUrl: bsky.url });
    assert.equal(topics.length, 5);
    assert.equal(pick, 3);
  } finally { await bsky.close(); }
});
