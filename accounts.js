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

export function createAccounts({ dir, env = {}, adapters = {}, fetchImpl = fetch, now = () => new Date(), service = 'https://bsky.social' }) {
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

  const switchOn = (b) => { adapters.bluesky = blueskyAdapter({ handle: b.handle, appPassword: b.appPassword, service, fetchImpl }); };

  const threadsOn = (t) => { adapters.threads = threadsAdapter({ token: t.token, fetchImpl }); };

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
    if (data.bluesky) switchOn(data.bluesky);
    if (data.threads) threadsOn(data.threads);
  }).catch(() => {});

  async function status() {
    await ready;
    const data = await load();
    return PLATFORMS.map((platform) => {
      if (platform === 'bluesky' && data.bluesky) return { platform, connected: true, handle: data.bluesky.handle, source: 'desk', checkedAt: data.bluesky.checkedAt ?? null };
      if (platform === 'threads' && data.threads) {
        const t = data.threads;
        return { platform, connected: true, handle: t.username, source: 'desk', checkedAt: t.checkedAt ?? null, expiresAt: t.expiresAt, renewedAt: t.refreshedAt ?? null, renewError: t.renewError ?? null };
      }
      if (platform === 'bluesky' && env.BLUESKY_HANDLE && adapters.bluesky) return { platform, connected: true, handle: env.BLUESKY_HANDLE, source: 'mini', checkedAt: null };
      if (adapters[platform]) return { platform, connected: true, handle: null, source: 'mini', checkedAt: null };
      return { platform, connected: false, handle: null, source: null, checkedAt: null };
    });
  }
  const one = async (platform) => (await status()).find((a) => a.platform === platform);

  // Refusals are logged (reason only, never the password) so a failed try can be traced on the Mini.
  async function connect(platform, body = {}) {
    try { return await connectOnce(platform, body); } catch (err) {
      console.warn(`accounts: ${platform} not connected: ${err.message}`);
      throw err;
    }
  }

  async function connectOnce(platform, body = {}) {
    if (platform === 'threads') return connectThreads(body);
    if (platform !== 'bluesky') throw new InputError(400, 'Only Bluesky and Threads can be connected from here so far');
    const handle = String(body.handle ?? '').trim().replace(/^@/, '').toLowerCase();
    const appPassword = String(body.appPassword ?? '').trim();
    if (!HANDLE.test(handle)) throw new InputError(400, 'Enter your Bluesky handle, like biancaeast.com or name.bsky.social');
    if (!APP_PASSWORD.test(appPassword)) throw new InputError(400, 'That is not an app password. Make one in Bluesky (Settings, Privacy and security, App passwords): it looks like xxxx-xxxx-xxxx-xxxx. Never use your main password.');
    const session = await signIn(handle, appPassword);
    const data = await load();
    data.bluesky = { handle: session.handle || handle, appPassword, did: session.did ?? null, connectedAt: now().toISOString(), checkedAt: now().toISOString() };
    await save(data);
    switchOn(data.bluesky);
    return one('bluesky');
  }

  // Threads: paste a token. With the app secret, a 1-hour token is swapped for a 60-day one
  // (the secret is used once and not kept).
  async function connectThreads(body) {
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
    data.threads = { token, username: me.username ?? null, id: me.id ?? null, connectedAt: at.toISOString(), checkedAt: at.toISOString(),
      expiresAt: new Date(at.getTime() + expiresIn * 1000).toISOString(), refreshedAt: null, renewError: null };
    await save(data);
    threadsOn(data.threads);
    return one('threads');
  }

  // Run every few hours: renews the Threads token about weekly, so it never reaches its 60 days.
  async function renewDue() {
    const data = await load();
    const t = data.threads;
    if (!t) return;
    const last = Date.parse(t.refreshedAt ?? t.connectedAt);
    if (now().getTime() - last < RENEW_EVERY_DAYS * DAY) return;
    try {
      const r = await threadsGet('/refresh_access_token', { grant_type: 'th_refresh_token', access_token: t.token });
      t.token = r.access_token;
      t.refreshedAt = now().toISOString();
      t.expiresAt = new Date(now().getTime() + (Number(r.expires_in) > 0 ? Number(r.expires_in) : 60 * 86400) * 1000).toISOString();
      t.renewError = null;
      threadsOn(t);
    } catch (err) {
      t.renewError = err.message;
      console.warn(`accounts: threads renewal failed: ${err.message}`);
    }
    await save(data);
  }

  async function check(platform) {
    if (platform === 'threads') {
      const data = await load();
      if (!data.threads) return one(platform);
      const me = await threadsMe(data.threads.token);
      data.threads.username = me.username ?? data.threads.username;
      data.threads.checkedAt = now().toISOString();
      await save(data);
      return one(platform);
    }
    const data = await load();
    if (platform !== 'bluesky' || !data.bluesky) return one(platform);
    await signIn(data.bluesky.handle, data.bluesky.appPassword);
    data.bluesky.checkedAt = now().toISOString();
    await save(data);
    return one('bluesky');
  }

  async function disconnect(platform) {
    const data = await load();
    if (platform === 'bluesky' && data.bluesky) {
      delete data.bluesky;
      await save(data);
      delete adapters.bluesky;
    }
    if (platform === 'threads' && data.threads) {
      delete data.threads;
      await save(data);
      delete adapters.threads;
    }
    return one(platform);
  }

  return { ready, status, connect, check, disconnect, renewDue };
}
