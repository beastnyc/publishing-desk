// Which channels can publish on their own. Each is on only when its sign-in is set on the Mini.
import { blueskyAdapter } from './bluesky.js';

export function adaptersFromEnv(env) {
  const adapters = {};
  if (env.BLUESKY_HANDLE && env.BLUESKY_APP_PASSWORD) {
    adapters.bluesky = blueskyAdapter({ handle: env.BLUESKY_HANDLE, appPassword: env.BLUESKY_APP_PASSWORD, service: env.BLUESKY_SERVICE || undefined });
  }
  return adapters;
}
