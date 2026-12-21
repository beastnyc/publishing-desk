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
  async function call(path, { body, raw, type, token, method = body || raw ? 'POST' : 'GET' } = {}) {
    const res = await fetchImpl(`${service}/xrpc/${path}`, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(raw ? { 'content-type': type } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
      signal: AbortSignal.timeout(20_000),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, json };
  }

  return {
    async publish({ text, key, media = [] }) {
      const length = graphemes(text);
      if (length > 300) throw new Error(`${length} characters; Bluesky allows 300`);
      if (media.some((m) => String(m.type).startsWith('video/'))) throw new Error('Posting video to Bluesky from the Desk isn\'t supported yet. Post this one yourself, or swap the video for images.');
      const session = await call('com.atproto.server.createSession', { body: { identifier: handle, password: appPassword } });
      if (!session.ok) throw new Error(`Bluesky sign-in failed: ${session.json.message || session.json.error || session.status}`);
      const { accessJwt: token, did } = session.json;
      const who = session.json.handle || handle;
      const url = `https://bsky.app/profile/${who}/post/${key}`;
      const q = new URLSearchParams({ repo: did, collection: 'app.bsky.feed.post', rkey: key });
      const existing = await call(`com.atproto.repo.getRecord?${q}`, { token });
      if (existing.ok) return { url };
      const facets = linkFacets(text);
      const images = [];
      for (const m of media.slice(0, 4)) {
        if (!m.bytes) throw new Error(`The image ${m.file ?? ''} is missing on the Mini`);
        const up = await call('com.atproto.repo.uploadBlob', { raw: m.bytes, type: m.type, token });
        if (!up.ok) throw new Error(`Bluesky refused an image: ${up.json.message || up.json.error || up.status}`);
        images.push({ alt: m.alt || '', image: up.json.blob });
      }
      const created = await call('com.atproto.repo.createRecord', {
        token,
        body: {
          repo: did, collection: 'app.bsky.feed.post', rkey: key,
          record: { $type: 'app.bsky.feed.post', text, createdAt: now().toISOString(), langs: ['en'], ...(facets.length ? { facets } : {}), ...(images.length ? { embed: { $type: 'app.bsky.embed.images', images } } : {}) },
        },
      });
      if (!created.ok) throw new Error(`Bluesky refused the post: ${created.json.message || created.json.error || created.status}`);
      return { url };
    },
  };
}
