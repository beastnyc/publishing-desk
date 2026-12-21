// Threads publisher: text posts through Meta's Threads API, with a token from a Meta developer app
// where Bianca is the tester (threads_basic + threads_content_publish).
// Two steps: make a container, then publish it. Before posting, the latest posts are checked so a
// retry never posts the same text twice.

const graphemes = (text) => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].length;

export function threadsAdapter({ base = 'https://graph.threads.net/v1.0', token, fetchImpl = fetch }) {
  async function call(method, path, params = {}) {
    const q = new URLSearchParams({ ...params, access_token: token });
    const res = await fetchImpl(`${base}/${path}?${q}`, { method, signal: AbortSignal.timeout(30_000) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Threads: ${json.error?.message || res.status}`);
    return json;
  }

  return {
    async publish({ text, media = [] }) {
      if (media.length) throw new Error('Threads can only post images from a public web address, which isn\'t set up yet. Post this one yourself, or remove the image.');
      const length = graphemes(text);
      if (length > 500) throw new Error(`${length} characters; Threads allows 500`);
      const recent = await call('GET', 'me/threads', { fields: 'id,text,permalink', limit: '10' });
      const already = (recent.data ?? []).find((p) => p.text === text && p.permalink);
      if (already) return { url: already.permalink };
      const container = await call('POST', 'me/threads', { media_type: 'TEXT', text });
      const post = await call('POST', 'me/threads_publish', { creation_id: container.id });
      const { permalink } = await call('GET', post.id, { fields: 'permalink' });
      if (!permalink?.startsWith('https://')) throw new Error('Threads: posted, but no link came back. Check Threads and paste the link.');
      return { url: permalink };
    },
  };
}
