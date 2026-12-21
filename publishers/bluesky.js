// Bluesky publisher: posts with an app password (Settings → Privacy and security → App passwords).
// The record key is the cut's publish key, so a retry finds the earlier post instead of making a second one.

const S32 = '234567abcdefghijklmnopqrstuvwxyz';

// A 13-character sortable id (the AT Protocol "TID" format), from a time and a random clock id.
export function tid(date = new Date(), clockId = Math.floor(Math.random() * 1024)) {
  let n = (BigInt(date.getTime()) * 1000n) << 10n | BigInt(clockId & 1023);
  let out = '';
  for (let i = 0; i < 13; i++) { out = S32[Number(n & 31n)] + out; n >>= 5n; }
  return out;
}

const graphemes = (text) => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].length;

// Links only become clickable on Bluesky with facets, which count bytes, not characters.
export function linkFacets(text) {
  const enc = new TextEncoder();
  const facets = [];
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g)) {
    const byteStart = enc.encode(text.slice(0, m.index)).length;
    facets.push({
      index: { byteStart, byteEnd: byteStart + enc.encode(m[0]).length },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri: m[0] }],
    });
  }
  return facets;
}

export function blueskyAdapter({ service = 'https://bsky.social', handle, appPassword, now = () => new Date(), fetchImpl = fetch }) {
  async function call(path, { body, token, method = body ? 'POST' : 'GET' } = {}) {
    const res = await fetchImpl(`${service}/xrpc/${path}`, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, json };
  }

  return {
    async publish({ text, key }) {
      const length = graphemes(text);
      if (length > 300) throw new Error(`${length} characters; Bluesky allows 300`);
      const session = await call('com.atproto.server.createSession', { body: { identifier: handle, password: appPassword } });
      if (!session.ok) throw new Error(`Bluesky sign-in failed: ${session.json.message || session.json.error || session.status}`);
      const { accessJwt: token, did } = session.json;
      const who = session.json.handle || handle;
      const url = `https://bsky.app/profile/${who}/post/${key}`;
      const q = new URLSearchParams({ repo: did, collection: 'app.bsky.feed.post', rkey: key });
      const existing = await call(`com.atproto.repo.getRecord?${q}`, { token });
      if (existing.ok) return { url };
      const facets = linkFacets(text);
      const created = await call('com.atproto.repo.createRecord', {
        token,
        body: {
          repo: did, collection: 'app.bsky.feed.post', rkey: key,
          record: { $type: 'app.bsky.feed.post', text, createdAt: now().toISOString(), langs: ['en'], ...(facets.length ? { facets } : {}) },
        },
      });
      if (!created.ok) throw new Error(`Bluesky refused the post: ${created.json.message || created.json.error || created.status}`);
      return { url };
    },
  };
}
