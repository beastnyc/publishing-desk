// Instagram publisher (Instagram API with Instagram Login, graph.instagram.com).
// Instagram fetches the photo itself from a public link, so each post borrows a link from `photoLink`
// just for the minute it takes, then the link is removed. One JPEG photo per post for now.

export const IG_BASE = 'https://graph.instagram.com/v26.0';
const CAPTION_LIMIT = 2200;

export function instagramAdapter({ token, userId, fetchImpl = fetch, photoLink = null, base = IG_BASE, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  async function call(method, path, params = {}) {
    const q = new URLSearchParams({ ...params, access_token: token });
    const res = await fetchImpl(`${base}/${path}?${q}`, { method, signal: AbortSignal.timeout(30_000) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Instagram: ${json.error?.message || res.status}`);
    return json;
  }

  return {
    async publish({ text, media = [] }) {
      const photos = media.filter((m) => String(m.type).startsWith('image/'));
      if (media.some((m) => String(m.type).startsWith('video/'))) throw new Error('Posting video to Instagram from the Desk isn\'t supported yet. Post this one yourself.');
      if (!photos.length) throw new Error('Instagram needs a photo. Add a JPEG photo to this post.');
      if (photos.length > 1) throw new Error('Instagram posts from the Desk take one photo for now. Keep one, or post this one yourself.');
      if (photos[0].type !== 'image/jpeg') throw new Error('Instagram takes JPEG photos only. Swap the photo for a .jpg.');
      if (text.length > CAPTION_LIMIT) throw new Error(`${text.length.toLocaleString('en-US')} characters; Instagram captions allow 2,200`);
      if (!photoLink || photoLink.ready === false) throw new Error('Instagram\'s photo link isn\'t set up yet, so this wasn\'t posted. Post it yourself for now.');

      const shared = await photoLink.share(photos[0]);
      try {
        const container = await call('POST', `${userId}/media`, { image_url: shared.url, caption: text });
        let status = 'IN_PROGRESS';
        for (let i = 0; i < 20 && status !== 'FINISHED'; i++) {
          ({ status_code: status } = await call('GET', container.id, { fields: 'status_code' }));
          if (status === 'ERROR' || status === 'EXPIRED') throw new Error('Instagram couldn\'t process the photo. Try a smaller JPEG, or post it yourself.');
          if (status !== 'FINISHED') await sleep(3000);
        }
        if (status !== 'FINISHED') throw new Error('Instagram took too long with the photo. Try again in a few minutes.');
        const post = await call('POST', `${userId}/media_publish`, { creation_id: container.id });
        const { permalink } = await call('GET', post.id, { fields: 'permalink' });
        if (!permalink?.startsWith('https://')) throw new Error('Instagram: posted, but no link came back. Check Instagram and paste the link.');
        return { url: permalink };
      } finally {
        await shared.remove().catch(() => {});
      }
    },
  };
}
