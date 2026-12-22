import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createStore } from './store.js';
import { importIntoCut, setAnchor, writingHomeClient } from './writing-home.js';
import { addIdea, addOwnIdea, keyMatches, listIdeas, setIdeaStatus, useIdea } from './ideas.js';
import { checkFor, saveCheck, saveMonthly } from './check.js';
import { approveCut, editCut, markPosted, scheduleCut, skipCut } from './cuts.js';
import { addChannel, addDestination, destinationsOf, editDestination } from './destinations.js';
import { loadBrands } from './brands.js';
import { createAccounts } from './accounts.js';
import { createPhotoLinks } from './photo-link.js';
import { isDay, loadSeasons } from './seasons.js';
import { createPublisher } from './publisher.js';
import { createPosts } from './posts.js';
import { addFeed, fetchFeed, findFeed, listFeeds, removeFeed } from './feeds.js';
import { insightsFor } from './insights.js';
import { askMargot, margotFromEnv } from './margot.js';
import { addTemplate, deleteTemplate, listTemplates } from './templates.js';
import { nextFreeSlot, postingTimesOf, setPostingTimes, slotsFor, timeForDay } from './posting-times.js';
import { checkMix, mediaStore, readBody } from './media.js';
import path from 'node:path';
import { adaptersFromEnv } from './publishers/index.js';
import { addCutToWeek, boardFor, createWeek, InputError, isIsoDay, localDay, mondayOf } from './weeks.js';

const PUBLIC = new URL('./public/', import.meta.url);
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/route.js': ['route.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
const DEFAULT_DATA = fileURLToPath(new URL('./data/', import.meta.url));

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new InputError(400, 'Body is not valid JSON'); }
}

export function createServer({
  store = createStore({ dir: DEFAULT_DATA }),
  now = () => new Date(),
  ideasKey = process.env.PUBLISHING_DESK_IDEAS_KEY ?? '',
  writingHomeUrl = process.env.WRITING_HOME_URL ?? 'http://127.0.0.1:5193',
  adapters = adaptersFromEnv(process.env, { dataDir: path.dirname(store.file) }),
  feedFetch = undefined,
  margot = margotFromEnv(process.env),
  feedLookup = undefined,
  brandsFetch = fetch,
  seasonsFetch = fetch,
  accounts = undefined,
  photoLinks = undefined,
} = {}) {
  const wh = writingHomeClient(writingHomeUrl);
  const feedCache = new Map();
  // One write at a time, so two quick taps can't overwrite each other.
  let queue = Promise.resolve();
  const mutate = (fn) => {
    const run = queue.then(async () => {
      const data = await store.load();
      const result = fn(data);
      await store.save(data);
      return result;
    });
    queue = run.catch(() => {});
    return run;
  };
  const media = mediaStore(path.join(path.dirname(store.file), 'media'));
  const loadMedia = async (cut) => Promise.all((cut.media ?? []).map(async (m) => ({ ...m, bytes: await media.read(m.file) })));
  const publisher = createPublisher({ mutate, now, adapters, loadMedia });
  const photos = photoLinks ?? createPhotoLinks({ dir: path.dirname(store.file) });
  const acc = accounts ?? createAccounts({ dir: path.dirname(store.file), env: process.env, adapters, channels: async () => destinationsOf(await store.load()), photoLink: photos.link });
  const unapprove = (cut) => { if (cut.status === 'approved' || cut.status === 'skipped') Object.assign(cut, { status: 'draft', approvedFingerprint: null, approvedAt: null, scheduledAt: null }); };

  async function api(req, res, pathname) {
    if (req.method === 'POST' && pathname === '/api/weeks') {
      const body = await readJson(req);
      return send(res, 201, { ...(await mutate((data) => createWeek(data, body))), autoPublish: publisher.channels() });
    }
    if (pathname === '/api/writing-home/drafts' && req.method === 'GET') {
      return send(res, 200, await wh.drafts());
    }
    const an = pathname.match(/^\/api\/weeks\/(\d{4}-\d{2}-\d{2})\/anchor$/);
    if (an && req.method === 'POST') {
      const body = await readJson(req);
      const piece = await wh.piece(body.project, body.card);
      return send(res, 200, { ...(await mutate((data) => setAnchor(data, an[1], piece))), autoPublish: publisher.channels() });
    }
    const im = pathname.match(/^\/api\/cuts\/([^/]+)\/import$/);
    if (im && req.method === 'POST') {
      const body = await readJson(req);
      const piece = await wh.piece(body.project, body.card);
      return send(res, 200, await mutate((data) => importIntoCut(data, im[1], piece)));
    }
    if (pathname === '/api/ideas' && req.method === 'POST') {
      if (!ideasKey) throw new InputError(503, 'Ideas key is not set on this server');
      const given = (req.headers.authorization ?? '').replace(/^Bearer /, '');
      if (!keyMatches(given, ideasKey)) throw new InputError(401, 'Wrong or missing ideas key');
      const body = await readJson(req);
      return send(res, 201, await mutate((data) => addIdea(data, body, now())));
    }
    if (pathname === '/api/ideas/mine' && req.method === 'POST') {
      const body = await readJson(req);
      return send(res, 201, await mutate((data) => addOwnIdea(data, body, now())));
    }
    if (pathname === '/api/ideas' && req.method === 'GET') {
      const status = new URL(req.url, 'http://localhost').searchParams.get('status');
      return send(res, 200, listIdeas(await store.load(), status));
    }
    const idm = pathname.match(/^\/api\/ideas\/([^/]+)(\/use)?$/);
    if (idm && req.method === 'PATCH' && !idm[2]) {
      const body = await readJson(req);
      return send(res, 200, await mutate((data) => setIdeaStatus(data, idm[1], body)));
    }
    if (idm && req.method === 'POST' && idm[2]) {
      const body = await readJson(req);
      return send(res, 200, await mutate((data) => useIdea(data, idm[1], body)));
    }
    if (pathname === '/api/brands' && req.method === 'GET') {
      const r = await loadBrands({ ...(await store.load()) }, brandsFetch);
      if (r.live) await mutate((data) => { data.brands = r.brands; });
      return send(res, 200, r);
    }
    if (pathname === '/api/photo-link' && req.method === 'GET') return send(res, 200, await photos.status());
    if (pathname === '/api/photo-link' && req.method === 'POST') return send(res, 200, await photos.connect(await readJson(req)));
    if (pathname === '/api/photo-link/check' && req.method === 'POST') return send(res, 200, await photos.check());
    if (pathname === '/api/photo-link' && req.method === 'DELETE') return send(res, 200, await photos.disconnect());
    if (pathname === '/api/accounts' && req.method === 'GET') return send(res, 200, await acc.status());
    const am = pathname.match(/^\/api\/accounts\/([a-z0-9-]+)(\/check)?$/);
    if (am && req.method === 'POST' && am[2]) return send(res, 200, await acc.check(am[1]));
    if (am && req.method === 'POST') return send(res, 200, await acc.connect(am[1], await readJson(req)));
    if (am && req.method === 'DELETE' && !am[2]) return send(res, 200, await acc.disconnect(am[1]));
    if (pathname === '/api/seasons' && req.method === 'GET') {
      const q = new URL(req.url, 'http://x').searchParams;
      const from = q.get('from');
      const to = q.get('to');
      if (!isDay(from) || !isDay(to) || from > to) throw new InputError(400, 'from and to must be YYYY-MM-DD dates, from first');
      return send(res, 200, await loadSeasons({ from, to }, seasonsFetch));
    }
    if (pathname === '/api/channels' && req.method === 'POST') {
      const body = await readJson(req);
      return send(res, 201, await mutate((data) => addChannel(data, body)));
    }
    if (pathname === '/api/destinations' && req.method === 'GET') {
      return send(res, 200, destinationsOf(await store.load()));
    }
    if (pathname === '/api/destinations' && req.method === 'POST') {
      const body = await readJson(req);
      return send(res, 201, await mutate((data) => addDestination(data, body)));
    }
    const d = pathname.match(/^\/api\/destinations\/([^/]+)$/);
    if (d && req.method === 'PATCH') {
      const body = await readJson(req);
      return send(res, 200, await mutate((data) => editDestination(data, d[1], body)));
    }
    if (pathname === '/api/insights' && req.method === 'GET') {
      const only = new URL(req.url, 'http://x').searchParams.get('channels');
      return send(res, 200, insightsFor(await store.load(), now(), only ? new Set(only.split(',')) : null));
    }
    if (pathname === '/api/margot/suggest' && req.method === 'POST') {
      const body = await readJson(req);
      const data = await store.load();
      const idea = body.ideaId ? (data.ideas ?? []).find((i) => i.id === body.ideaId) ?? null : null;
      if (body.ideaId && !idea) throw new InputError(404, 'No such idea');
      // A brand's channel (instagram-myhyperfix) goes to Margot as its platform, so she knows the limit.
      const channel = body.channel ? destinationsOf(data).find((d) => d.id === body.channel)?.platform ?? body.channel : null;
      return send(res, 200, await askMargot(margot, { task: body.task, text: body.text, channel, idea }));
    }
    if (pathname === '/api/feeds' && req.method === 'GET') {
      return send(res, 200, listFeeds(await store.load()));
    }
    if (pathname === '/api/feeds' && req.method === 'POST') {
      const body = await readJson(req);
      return send(res, 201, await mutate((data) => addFeed(data, body)));
    }
    const fd = pathname.match(/^\/api\/feeds\/([^/]+)(?:\/(items|save))?$/);
    if (fd && req.method === 'DELETE' && !fd[2]) {
      return send(res, 200, await mutate((data) => removeFeed(data, fd[1])));
    }
    if (fd && req.method === 'GET' && fd[2] === 'items') {
      const feed = findFeed(await store.load(), fd[1]);
      const cached = feedCache.get(feed.url);
      if (cached && Date.now() - cached.at < 30 * 60_000) return send(res, 200, cached.result);
      const result = await fetchFeed(feed.url, { ...(feedFetch ? { fetchImpl: feedFetch } : {}), ...(feedLookup ? { lookup: feedLookup } : {}) });
      feedCache.set(feed.url, { at: Date.now(), result });
      return send(res, 200, result);
    }
    if (fd && req.method === 'POST' && fd[2] === 'save') {
      const { title, link } = await readJson(req);
      return send(res, 201, await mutate((data) => {
        const feed = findFeed(data, fd[1]);
        const idea = addOwnIdea(data, { text: `Respond to: ${String(title ?? '').trim() || 'a post'}` }, now());
        let url = null;
        try { if (new URL(link).protocol === 'https:') url = new URL(link).href; } catch { /* no link */ }
        idea.source = { label: feed.name, url, private: false };
        idea.author = 'feed';
        return idea;
      }));
    }
    if (pathname === '/api/templates' && req.method === 'GET') {
      return send(res, 200, listTemplates(await store.load()));
    }
    if (pathname === '/api/templates' && req.method === 'POST') {
      const body = await readJson(req);
      return send(res, 201, await mutate((data) => addTemplate(data, body)));
    }
    const tp = pathname.match(/^\/api\/templates\/([^/]+)$/);
    if (tp && req.method === 'DELETE') {
      return send(res, 200, await mutate((data) => deleteTemplate(data, tp[1])));
    }
    if (pathname === '/api/posts' && req.method === 'POST') {
      const body = await readJson(req);
      return send(res, 201, await mutate((data) => createPosts(data, body, now())));
    }
    if (pathname === '/api/posting-times' && req.method === 'GET') {
      return send(res, 200, postingTimesOf(await store.load()));
    }
    const pt = pathname.match(/^\/api\/posting-times\/([^/]+)(\/next)?$/);
    if (pt && req.method === 'PUT' && !pt[2]) {
      const body = await readJson(req);
      return send(res, 200, await mutate((data) => setPostingTimes(data, pt[1], body)));
    }
    if (pt && req.method === 'GET' && pt[2]) {
      const count = Math.min(Math.max(Number(new URL(req.url, 'http://x').searchParams.get('count')) || 10, 1), 50);
      return send(res, 200, slotsFor(await store.load(), pt[1], now(), count));
    }
    const mv = pathname.match(/^\/api\/cuts\/([^/]+)\/move$/);
    if (mv && req.method === 'POST') {
      const { day } = await readJson(req);
      if (day !== null && !isIsoDay(day)) throw new InputError(400, 'day must be YYYY-MM-DD, or null for No date');
      return send(res, 200, await mutate((data) => {
        const cut = data.cuts.find((c) => c.id === mv[1]);
        if (!cut) throw new InputError(404, 'No such cut');
        if (cut.status !== 'approved') throw new InputError(409, 'Approve this exact text before scheduling it');
        const at = day === null ? null : timeForDay(data, cut, day).toISOString();
        return scheduleCut(data, cut.id, { at }, now());
      }));
    }
    if (pathname === '/api/calendar' && req.method === 'GET') {
      const month = new URL(req.url, 'http://x').searchParams.get('month') ?? '';
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InputError(400, 'month must be YYYY-MM');
      const inMonth = (iso) => iso && localDay(new Date(iso)).startsWith(month);
      const cuts = (await store.load()).cuts.filter((c) => c.status !== 'skipped' && inMonth(c.status === 'posted' ? c.postedAt : c.scheduledAt));
      return send(res, 200, cuts);
    }
    const qu = pathname.match(/^\/api\/cuts\/([^/]+)\/queue$/);
    if (qu && req.method === 'POST') {
      return send(res, 200, await mutate((data) => {
        const cut = data.cuts.find((c) => c.id === qu[1]);
        if (!cut) throw new InputError(404, 'No such cut');
        if (cut.status !== 'approved') throw new InputError(409, 'Approve this exact text before scheduling it');
        return scheduleCut(data, cut.id, { at: nextFreeSlot(data, cut.platform, now()) }, now());
      }));
    }
    const wc = pathname.match(/^\/api\/weeks\/(\d{4}-\d{2}-\d{2})\/cuts$/);
    if (wc && req.method === 'POST') {
      const body = await readJson(req);
      return send(res, 201, await mutate((data) => addCutToWeek(data, wc[1], body)));
    }
    const k = pathname.match(/^\/api\/weeks\/(\d{4}-\d{2}-\d{2})\/check$/);
    if (k && req.method === 'GET') {
      return send(res, 200, checkFor(await store.load(), k[1], localDay(now())));
    }
    if (k && req.method === 'PUT') {
      const body = await readJson(req);
      return send(res, 200, await mutate((data) => saveCheck(data, k[1], body, now())));
    }
    if (req.method === 'GET' && pathname === '/api/monthly') {
      return send(res, 200, (await store.load()).monthly);
    }
    const mo = pathname.match(/^\/api\/monthly\/([^/]+)$/);
    if (mo && req.method === 'PUT') {
      const body = await readJson(req);
      return send(res, 200, await mutate((data) => saveMonthly(data, mo[1], body)));
    }
    const md = pathname.match(/^\/api\/cuts\/([^/]+)\/media(?:\/([^/]+))?$/);
    if (md && req.method === 'POST' && !md[2]) {
      const buf = await readBody(req);
      const alt = new URL(req.url, 'http://x').searchParams.get('alt') ?? '';
      const cut0 = (await store.load()).cuts.find((c) => c.id === md[1]);
      if (!cut0) throw new InputError(404, 'No such cut');
      const item = await media.add(cut0, buf, { alt });
      let saved;
      try {
        saved = await mutate((data) => {
          const cut = data.cuts.find((c) => c.id === md[1]);
          checkMix(cut.media ?? [], item.type);
          cut.media = [...(cut.media ?? []), item];
          unapprove(cut);
          return cut;
        });
      } catch (err) {
        await media.remove(item.file); // don't leave an orphan file behind
        throw err;
      }
      return send(res, 200, saved);
    }
    if (md && req.method === 'DELETE' && md[2]) {
      const cut = await mutate((data) => {
        const c = data.cuts.find((x) => x.id === md[1]);
        if (!c) throw new InputError(404, 'No such cut');
        if (c.status === 'posted') throw new InputError(409, 'This post is already published');
        c.media = (c.media ?? []).filter((m) => m.file !== md[2]);
        unapprove(c);
        return c;
      });
      await media.remove(md[2]);
      return send(res, 200, cut);
    }
    const c = pathname.match(/^\/api\/cuts\/([^/]+)(?:\/(approve|posted|skip|schedule|publish))?$/);
    if (c) {
      const [, id, action] = c;
      if (req.method === 'PATCH' && !action) {
        const body = await readJson(req);
        return send(res, 200, await mutate((data) => editCut(data, id, body)));
      }
      if (req.method === 'POST' && action === 'approve') {
        return send(res, 200, await mutate((data) => approveCut(data, id, now())));
      }
      if (req.method === 'POST' && action === 'posted') {
        const body = await readJson(req);
        return send(res, 200, await mutate((data) => markPosted(data, id, body, now())));
      }
      if (req.method === 'POST' && action === 'skip') {
        return send(res, 200, await mutate((data) => skipCut(data, id)));
      }
      if (req.method === 'POST' && action === 'publish') {
        const { outcome, cut } = await publisher.publishOne(id, { force: true });
        if (outcome !== 'published' && outcome !== 'drafted') return send(res, outcome === 'failed' ? 502 : 409, { error: cut.publishError, cut });
        return send(res, 200, cut);
      }
      if (req.method === 'POST' && action === 'schedule') {
        const body = await readJson(req);
        return send(res, 200, await mutate((data) => scheduleCut(data, id, body, now())));
      }
    }
    const m = pathname.match(/^\/api\/weeks\/([^/]+)$/);
    if (req.method === 'GET' && m) {
      const weekOf = m[1] === 'current' ? mondayOf(localDay(now())) : m[1];
      if (!isIsoDay(weekOf) || mondayOf(weekOf) !== weekOf) {
        throw new InputError(400, 'Week must be a Monday, as YYYY-MM-DD');
      }
      return send(res, 200, { ...boardFor(await store.load(), weekOf), autoPublish: publisher.channels() });
    }
    send(res, 404, { error: 'Not found' });
  }

  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    try {
      if (pathname.startsWith('/api/')) return await api(req, res, pathname);
      const mf = req.method === 'GET' && pathname.match(/^\/media\/([^/]+)$/);
      if (mf) {
        const name = decodeURIComponent(mf[1]);
        const file = media.path(name);
        const info = file && await stat(file).catch(() => null);
        if (!info?.isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
        const head = { 'content-type': media.typeOf(name), 'cache-control': 'private, max-age=86400', 'accept-ranges': 'bytes' };
        // Safari only plays video when it can ask for byte ranges.
        const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
        if (r && (r[1] || r[2])) {
          const size = info.size;
          let start = r[1] ? Number(r[1]) : size - Number(r[2]);
          let end = r[1] && r[2] ? Math.min(Number(r[2]), size - 1) : size - 1;
          if (start < 0) start = 0;
          if (start >= size || start > end) {
            res.writeHead(416, { 'content-range': `bytes */${size}` });
            return res.end();
          }
          res.writeHead(206, { ...head, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
          return createReadStream(file, { start, end }).pipe(res);
        }
        res.writeHead(200, { ...head, 'content-length': info.size });
        return createReadStream(file).pipe(res);
      }
      const file = req.method === 'GET' && STATIC[pathname];
      if (file) {
        // no-cache: the browser checks for a newer copy every time, so updates show without a hard refresh.
        res.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-cache' });
        return res.end(await readFile(new URL(file[0], PUBLIC)));
      }
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      if (err instanceof InputError) return send(res, err.status, { error: err.message });
      console.error(err);
      send(res, 500, { error: 'Something went wrong on the server' });
    }
  });
  // Keep the Threads token fresh: check every 6 hours, renew about weekly.
  let renewTimer = null;
  server.on('listening', () => {
    acc.renewDue?.().catch(() => {});
    renewTimer = setInterval(() => acc.renewDue?.().catch(() => {}), 6 * 60 * 60 * 1000);
    renewTimer.unref();
  });
  server.on('close', () => clearInterval(renewTimer));
  server.publisher = publisher;
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 5194;
  const host = process.env.HOST || '127.0.0.1';
  const server = createServer();
  server.listen(port, host, () => {
    const channels = server.publisher.channels();
    console.log(`Publishing Desk on http://${host}:${port}/ (posts on its own to: ${channels.join(', ') || 'nothing yet'})`);
  });
  // Every minute, publish approved posts whose time has come.
  const tick = () => server.publisher.publishDue()
    .then((r) => { for (const k of ['published', 'failed']) if (r[k].length) console.log(`${new Date().toISOString()} ${k}: ${r[k].join(', ')}`); })
    .catch((err) => console.error('Publisher:', err));
  setInterval(tick, 60_000).unref?.();
  tick();
}
