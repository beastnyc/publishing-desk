import { randomUUID } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { InputError } from './errors.js';

// Inspiration feeds: sites and Bluesky accounts Bianca likes. The Desk only reads them;
// saving an item makes an idea that links back to the source. Nothing is copied into a post.
const MAX_FEEDS = 50;
const MAX_BYTES = 2 * 1024 * 1024;
const feedsOf = (data) => (data.feeds ??= []);

const NO_FEED = { 'instagram.com': 'Instagram', 'www.instagram.com': 'Instagram', 'tiktok.com': 'TikTok', 'www.tiktok.com': 'TikTok', 'threads.net': 'Threads', 'www.threads.net': 'Threads' };

export function feedUrlFor(input) {
  let u;
  try { u = new URL(String(input).trim()); } catch { throw new InputError(400, 'Paste a full link, starting with https://'); }
  if (u.protocol !== 'https:') throw new InputError(400, 'Feeds must be https:// links');
  if (NO_FEED[u.hostname]) throw new InputError(400, `${NO_FEED[u.hostname]} has no public feed to read; add a site or a Bluesky account instead`);
  const bsky = u.hostname === 'bsky.app' && u.pathname.match(/^\/profile\/([^/]+)\/?$/);
  if (bsky) return `https://bsky.app/profile/${bsky[1]}/rss`;
  return u.href;
}

export function isPrivateAddress(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v === '::' || v === '::1') return true;
  if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v);
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#'
  ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
  : ENT[e.toLowerCase()] ?? m));
const unwrap = (s) => { const c = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/); return c ? c[1] : s; };
const plain = (html) => decode(html.replace(/<\/?(p|br|div|li|ul|ol|h\d|blockquote)\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, ''))
  .replace(/\s+/g, ' ').trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i')); return m ? unwrap(m[1]) : ''; };
const httpsOnly = (s) => { try { const u = new URL(s.trim()); return u.protocol === 'https:' ? u.href : null; } catch { return null; } };
const isoOrNull = (s) => { const d = new Date(s.trim()); return s && !Number.isNaN(d.getTime()) ? d.toISOString() : null; };

// No title (Bluesky posts): the start of the text, cut at a word, with an ellipsis.
function shorten(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : max).replace(/[,;:.\s]+$/, '') + '…';
}

export function parseFeed(xml) {
  const text = String(xml);
  const blocks = [...text.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)].slice(0, 30);
  const head = text.replace(/<(item|entry)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi, '');
  const items = blocks.map(([, , b]) => {
    const atomLink = b.match(/<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) ?? b.match(/<link\b[^>]*href=["']([^"']+)["']/i);
    const link = httpsOnly(decode(atomLink ? atomLink[1] : tag(b, 'link')));
    const summary = plain(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content')).slice(0, 280);
    const title = plain(tag(b, 'title')).slice(0, 200) || shorten(summary, 100);
    return { title, link, date: isoOrNull(tag(b, 'pubDate') || tag(b, 'updated') || tag(b, 'published')), summary };
  });
  return { title: plain(tag(head, 'title')).slice(0, 120), items };
}

export function addFeed(data, { name, url } = {}) {
  const list = feedsOf(data);
  if (list.length >= MAX_FEEDS) throw new InputError(409, `Up to ${MAX_FEEDS} feeds`);
  const feedUrl = feedUrlFor(url);
  const n = typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : new URL(feedUrl).hostname;
  if (list.some((f) => f.url === feedUrl)) throw new InputError(409, 'That feed is already on the list');
  const feed = { id: randomUUID(), name: n, url: feedUrl, source: String(url).trim() };
  list.push(feed);
  return feed;
}

export const listFeeds = (data) => feedsOf(data);

export function removeFeed(data, id) {
  const list = feedsOf(data);
  const i = list.findIndex((f) => f.id === id);
  if (i < 0) throw new InputError(404, 'No such feed');
  return list.splice(i, 1)[0];
}

export function findFeed(data, id) {
  const f = feedsOf(data).find((x) => x.id === id);
  if (!f) throw new InputError(404, 'No such feed');
  return f;
}

// Fetch with care: https only, public addresses only (checked at every redirect),
// 10 second limit, 2 MB limit.
export async function fetchFeed(url, { fetchImpl = fetch, lookup = (h) => dnsLookup(h, { all: true }) } = {}) {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(current);
    if (u.protocol !== 'https:') throw new InputError(400, 'Feeds must stay on https://');
    const addrs = isIP(u.hostname) ? [{ address: u.hostname }] : await lookup(u.hostname).catch(() => []);
    if (!addrs.length) throw new InputError(502, `Couldn't find ${u.hostname}`);
    if (addrs.some((a) => isPrivateAddress(a.address))) throw new InputError(400, 'That address is on a private network, so the Desk won\'t read it');
    const res = await fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get('location');
      if (!next) throw new InputError(502, 'The feed sent a redirect with no address');
      current = new URL(next, current).href;
      continue;
    }
    if (!res.ok) throw new InputError(502, `The feed answered ${res.status}`);
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) throw new InputError(502, 'The feed is too big');
    const body = await res.text();
    if (body.length > MAX_BYTES) throw new InputError(502, 'The feed is too big');
    return parseFeed(body);
  }
  throw new InputError(502, 'Too many redirects');
}
