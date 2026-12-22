// Connect accounts from Settings instead of editing files on the Mini.
// Logins are kept in data/accounts.json (outside git, readable only by the Mini user)
// and are never sent back to the browser. Connecting tests the sign-in and posts nothing.
// Each post still needs Bianca's yes on its exact text before it goes out.
import { readFile, writeFile, rename, chmod, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { blueskyAdapter } from './publishers/bluesky.js';
import { InputError } from './errors.js';

const PLATFORMS = ['bluesky', 'threads', 'tiktok', 'instagram', 'substack'];
const APP_PASSWORD = /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i;
const HANDLE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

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

  // A login saved here switches publishing on at startup.
  const ready = load().then((data) => { if (data.bluesky) switchOn(data.bluesky); }).catch(() => {});

  async function status() {
    await ready;
    const data = await load();
    return PLATFORMS.map((platform) => {
      if (platform === 'bluesky' && data.bluesky) return { platform, connected: true, handle: data.bluesky.handle, source: 'desk', checkedAt: data.bluesky.checkedAt ?? null };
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
    if (platform !== 'bluesky') throw new InputError(400, 'Only Bluesky can be connected from here so far');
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

  async function check(platform) {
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
    return one(platform);
  }

  return { ready, status, connect, check, disconnect };
}
