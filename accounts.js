// Connect accounts from Settings instead of editing files on the Mini.
// Logins are kept in data/accounts.json (outside git, readable only by the Mini user)
// and are never sent back to the browser. Connecting tests the sign-in and posts nothing.
// Each post still needs Bianca's yes on its exact text before it goes out.
import { readFile, writeFile, rename, chmod, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { blueskyAdapter } from './publishers/bluesky.js';
import { threadsAdapter } from './publishers/threads.js';
import { InputError } from './errors.js';

const PLATFORMS = ['bluesky', 'threads', 'tiktok', 'instagram', 'substack'];
const APP_PASSWORD = /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i;
const HANDLE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

const DAY = 86_400_000;
const THREADS = 'https://graph.threads.net';
const RENEW_EVERY_DAYS = 7; // Meta lets a 60-day token be renewed once it is a day old; weekly keeps it far from expiring.

export function createAccounts({ dir, env = {}, adapters = {}, fetchImpl = fetch, now = () => new Date(), service = 'https://bsky.social', channels = async () => [] }) {
  const file = path.join(dir, 'accounts.json');

  async function load() {
    try { return JSON.parse(await readFile(file, 'utf8')); } catch (err) { if (err.code === 'ENOENT') return {}; throw err; }
  }
  async function save(data) {
    await mkdir(dir, { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    await chmod(temp, 0o600);
    await rename(temp, file);
  }

  async function signIn(handle, appPassword) {
    let res;
    try {
      res = await fetchImpl(`${service}/xrpc/com.atproto.server.createSession`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ identifier: handle, password: appPassword }), signal: AbortSignal.timeout(15_000),
      });
    } catch { throw new InputError(502, 'Could not reach Bluesky from the Mini. Try again in a minute.'); }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new InputError(400, `Bluesky said: ${json.message || json.error || res.status}`);
    return json;
  }

  // Logins are kept per channel: 'bluesky' and 'threads' are your own, and a brand's channel
  // (like 'bluesky-myhyperfix-org') has its own. A post only ever goes out through its own channel's login.
  const CONNECTABLE = ['bluesky', 'threads'];
  const bskyOn = (key, b) => { adapters[key] = blueskyAdapter({ handle: b.handle, appPassword: b.appPassword, service, fetchImpl }); };
  const threadsOn = (key, t) => { adapters[key] = threadsAdapter({ token: t.token, fetchImpl }); };
  const platformOfSaved = (key, entry) => entry.platform ?? key;
  const turnOn = (key, entry) => (platformOfSaved(key, entry) === 'threads' ? threadsOn : bskyOn)(key, entry);

  async function brandChannels() {
    try { return (await channels()).filter((c) => c.id !== c.platform && CONNECTABLE.includes(c.platform)); } catch { return []; }
  }
  // Which platform a channel id is, or a refusal.
  async function resolve(key) {
    if (PLATFORMS.includes(key)) return { platform: key, brandId: null };
    const ch = (await channels().catch(() => [])).find((c) => c.id === key);
    if (!ch) throw new InputError(404, 'No such channel');
    return { platform: ch.platform, brandId: ch.brandId ?? null };
  }

  async function threadsGet(pathname, params) {
    let res;
    try {
      res = await fetchImpl(`${THREADS}${pathname}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(15_000) });
    } catch { throw new InputError(502, 'Could not reach Threads from the Mini. Try again in a minute.'); }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new InputError(400, `Threads said: ${json.error?.message || res.status}`);
    return json;
  }
  const threadsMe = (token) => threadsGet('/v1.0/me', { fields: 'id,username', access_token: token });

  // A login saved here switches publishing on at startup.
  const ready = load().then((data) => {
    for (const [key, entry] of Object.entries(data)) if (entry && typeof entry === 'object') turnOn(key, entry);
  }).catch(() => {});

  function row(platform, entry) {
    if (platform === 'threads') {
      return { platform, connected: true, handle: entry.username, source: 'desk', checkedAt: entry.checkedAt ?? null, expiresAt: entry.expiresAt, renewedAt: entry.refreshedAt ?? null, renewError: entry.renewError ?? null };
    }
    return { platform, connected: true, handle: entry.handle, source: 'desk', checkedAt: entry.checkedAt ?? null };
  }

  async function status() {
    await ready;
    const data = await load();
    const own = PLATFORMS.map((platform) => {
      if (data[platform]) return row(platform, data[platform]);
      if (platform === 'bluesky' && env.BLUESKY_HANDLE && adapters.bluesky) return { platform, connected: true, handle: env.BLUESKY_HANDLE, source: 'mini', checkedAt: null };
      if (adapters[platform]) return { platform, connected: true, handle: null, source: 'mini', checkedAt: null };
      return { platform, connected: false, handle: null, source: null, checkedAt: null };
    });
    const brands = (await brandChannels()).map((c) => ({
      channel: c.id, brandId: c.brandId, label: c.handle ?? null,
      ...(data[c.id] ? row(c.platform, data[c.id]) : { platform: c.platform, connected: false, handle: null, source: null, checkedAt: null }),
    }));
    return [...own, ...brands];
  }
  const one = async (key) => (await status()).find((a) => (a.channel ?? a.platform) === key);

  // Refusals are logged (reason only, never the password) so a failed try can be traced on the Mini.
  async function connect(key, body = {}) {
    try { return await connectOnce(key, body); } catch (err) {
      console.warn(`accounts: ${key} not connected: ${err.message}`);
      throw err;
    }
  }

  // One login, one channel: the same account can't post for two brands.
  function refuseShared(data, key, platform, who) {
    for (const [k, e] of Object.entries(data)) {
      if (k === key || !e || platformOfSaved(k, e) !== platform) continue;
      const same = platform === 'threads' ? e.id && e.id === who : e.handle === who;
      if (same) throw new InputError(409, 'That account is already connected to another channel. Each brand needs its own account.');
    }
  }

  async function connectOnce(key, body = {}) {
    const { platform } = await resolve(key);
    if (platform === 'threads') return connectThreads(key, body);
    if (platform !== 'bluesky') throw new InputError(400, 'Only Bluesky and Threads can be connected from here so far');
    const handle = String(body.handle ?? '').trim().replace(/^@/, '').toLowerCase();
    const appPassword = String(body.appPassword ?? '').trim();
    if (!HANDLE.test(handle)) throw new InputError(400, 'Enter your Bluesky handle, like biancaeast.com or name.bsky.social');
    if (!APP_PASSWORD.test(appPassword)) throw new InputError(400, 'That is not an app password. Make one in Bluesky (Settings, Privacy and security, App passwords): it looks like xxxx-xxxx-xxxx-xxxx. Never use your main password.');
    const before = await load();
    refuseShared(before, key, 'bluesky', handle);
    const session = await signIn(handle, appPassword);
    const data = await load();
    refuseShared(data, key, 'bluesky', session.handle || handle);
    data[key] = { ...(key === 'bluesky' ? {} : { platform: 'bluesky' }), handle: session.handle || handle, appPassword, did: session.did ?? null, connectedAt: now().toISOString(), checkedAt: now().toISOString() };
    await save(data);
    bskyOn(key, data[key]);
    return one(key);
  }

  // Threads: paste a token. With the app secret, a 1-hour token is swapped for a 60-day one
  // (the secret is used once and not kept).
  async function connectThreads(key, body) {
    let token = String(body.token ?? '').trim();
    const appSecret = String(body.appSecret ?? '').trim();
    if (token.length < 40 || /\s/.test(token)) throw new InputError(400, 'Paste the whole Threads access token. It is a long string with no spaces.');
    let expiresIn = 60 * 86400;
    if (appSecret) {
      const ex = await threadsGet('/access_token', { grant_type: 'th_exchange_token', client_secret: appSecret, access_token: token });
      token = ex.access_token;
      if (Number(ex.expires_in) > 0) expiresIn = Number(ex.expires_in);
    }
    const me = await threadsMe(token);
    const at = now();
    const data = await load();
    refuseShared(data, key, 'threads', me.id);
    data[key] = { ...(key === 'threads' ? {} : { platform: 'threads' }), token, username: me.username ?? null, id: me.id ?? null, connectedAt: at.toISOString(), checkedAt: at.toISOString(),
      expiresAt: new Date(at.getTime() + expiresIn * 1000).toISOString(), refreshedAt: null, renewError: null };
    await save(data);
    threadsOn(key, data[key]);
    return one(key);
  }

  // Run every few hours: renews each Threads token about weekly, so none reaches its 60 days.
  async function renewDue() {
    const data = await load();
    let changed = false;
    for (const [key, t] of Object.entries(data)) {
      if (!t || platformOfSaved(key, t) !== 'threads') continue;
      const last = Date.parse(t.refreshedAt ?? t.connectedAt);
      if (now().getTime() - last < RENEW_EVERY_DAYS * DAY) continue;
      changed = true;
      try {
        const r = await threadsGet('/refresh_access_token', { grant_type: 'th_refresh_token', access_token: t.token });
        t.token = r.access_token;
        t.refreshedAt = now().toISOString();
        t.expiresAt = new Date(now().getTime() + (Number(r.expires_in) > 0 ? Number(r.expires_in) : 60 * 86400) * 1000).toISOString();
        t.renewError = null;
        threadsOn(key, t);
      } catch (err) {
        t.renewError = err.message;
        console.warn(`accounts: ${key} renewal failed: ${err.message}`);
      }
    }
    if (changed) await save(data);
  }

  async function check(key) {
    const data = await load();
    const e = data[key];
    if (!e) return one(key);
    if (platformOfSaved(key, e) === 'threads') {
      const me = await threadsMe(e.token);
      e.username = me.username ?? e.username;
    } else {
      await signIn(e.handle, e.appPassword);
    }
    e.checkedAt = now().toISOString();
    await save(data);
    return one(key);
  }

  async function disconnect(key) {
    const data = await load();
    if (data[key]) {
      delete data[key];
      await save(data);
      delete adapters[key];
    }
    return one(key);
  }

  return { ready, status, connect, check, disconnect, renewDue };
}
