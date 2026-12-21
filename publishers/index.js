// Which channels can publish on their own. Each is on only when its sign-in is set on the Mini.
import { blueskyAdapter } from './bluesky.js';
import { threadsAdapter } from './threads.js';
import { tiktokAdapter } from './tiktok.js';
import path from 'node:path';

export function adaptersFromEnv(env, { dataDir } = {}) {
  const adapters = {};
  if (env.BLUESKY_HANDLE && env.BLUESKY_APP_PASSWORD) {
    adapters.bluesky = blueskyAdapter({ handle: env.BLUESKY_HANDLE, appPassword: env.BLUESKY_APP_PASSWORD, service: env.BLUESKY_SERVICE || undefined });
  }
  if (env.THREADS_PUBLISH_TOKEN) adapters.threads = threadsAdapter({ token: env.THREADS_PUBLISH_TOKEN });
  if (env.TIKTOK_CLIENT_KEY && env.TIKTOK_CLIENT_SECRET && env.TIKTOK_REFRESH_TOKEN) {
    adapters.tiktok = tiktokAdapter({
      clientKey: env.TIKTOK_CLIENT_KEY, clientSecret: env.TIKTOK_CLIENT_SECRET, refreshToken: env.TIKTOK_REFRESH_TOKEN,
      // TikTok rotates refresh tokens; the newest is kept next to the data, outside git.
      tokenFile: dataDir ? path.join(dataDir, 'tiktok-token.json') : undefined,
    });
  }
  return adapters;
}
