// Trending topics for Margot's scout. Every topic comes through; Margot judges which fit Bianca's
// pillars and posts at most PICK of them. The keyword match is only a guess to help her.

const PILLAR_WORDS = {
  'The generalist problem': ['generalist', 'multipotential', 'multipotentialite', 'polymath', 'polyversatil', 'renaissance person',
    'many interests', 'career change', 'adhd', 'audhd', 'autism', 'autistic', 'neurodivergent', 'hyperfixation', 'special interest'],
  'Building in the open': ['build in public', 'building in public', 'side project', 'indie dev', 'indie hacker', 'open source',
    'coding', 'devlog', 'ai tools', 'vibe coding'],
  'Taking back the web': ['indieweb', 'indie web', 'personal website', 'personal websites', 'personal site', 'blog', 'blogs',
    'blogging', 'rss', 'small web', 'own your', 'algorithm', 'enshittification', 'fediverse', 'digital garden'],
  'Making stories': ['picture book', "children's book", 'childrens book', 'illustration', 'storytelling', 'manga', 'comics',
    'zine', 'zines', 'writing a book'],
};

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PATTERNS = Object.entries(PILLAR_WORDS).map(([pillar, words]) => [
  pillar,
  // Word starts must line up, so "ai" never matches inside "paint".
  new RegExp(`\\b(${words.map(escape).join('|')})`, 'i'),
]);

export function matchPillar(text) {
  for (const [pillar, re] of PATTERNS) if (re.test(text)) return pillar;
  return null;
}

const PICK = 3; // the desk also caps trending ideas at 3 a day
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`answered ${res.status}`);
  return res.json();
}

async function fromBluesky(base, today) {
  const body = await getJson(`${base}/xrpc/app.bsky.unspecced.getTrendingTopics?limit=25`);
  return (body.topics ?? []).map((t) => {
    const name = t.displayName || t.topic;
    return {
      text: name,
      match: [name, t.description ?? ''].join(' '),
      source: {
        label: 'Bluesky trending',
        url: t.link?.startsWith('/') ? `https://bsky.app${t.link}` : (t.link?.startsWith('https://') ? t.link : null),
        private: false,
      },
      dedupeKey: `trend:bluesky:${slug(t.topic)}:${today}`,
    };
  });
}

// Meta's terms: trend data is shown as sent, not rewritten.
async function fromThreads(base, token, today) {
  const q = new URLSearchParams({ country_code: 'US', access_token: token });
  const body = await getJson(`${base}/trending_topics?${q}`);
  return (body.trends ?? []).map((t) => ({
    text: t.description ? `${t.title}: ${t.description}` : t.title,
    match: `${t.title} ${t.description ?? ''}`,
    source: { label: 'Threads trending (US)', url: null, private: false },
    dedupeKey: `trend:threads:${t.trend_id}:${today}`,
  }));
}

export async function trending({ today, blueskyUrl, threadsUrl, threadsToken }) {
  const jobs = [];
  if (blueskyUrl) jobs.push(['Bluesky', () => fromBluesky(blueskyUrl, today)]);
  if (threadsUrl && threadsToken) jobs.push(['Threads', () => fromThreads(threadsUrl, threadsToken, today)]);
  const topics = [];
  const problems = [];
  for (const [label, job] of jobs) {
    try {
      for (const t of await job()) {
        const pillar = matchPillar(t.match) ?? '';
        topics.push({ kind: 'trending', text: t.text, pillar, source: t.source, dedupeKey: t.dedupeKey });
      }
    } catch (err) {
      problems.push(`${label} trending: ${err.message}`);
    }
  }
  // Keyword guesses first (sort is stable, so each network's order is kept).
  topics.sort((a, b) => (b.pillar ? 1 : 0) - (a.pillar ? 1 : 0));
  return { pick: PICK, topics, problems };
}
