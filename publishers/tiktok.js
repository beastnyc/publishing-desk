// TikTok: sends the video to your TikTok inbox as a draft. You open TikTok, add the caption and post.
// Apps that haven't passed TikTok's audit can't post publicly, so drafts are the honest option.
// Docs: developers.tiktok.com/docs/en/content-posting-api-reference-upload-video
import { readFile, rename, writeFile } from 'node:fs/promises';

const MB = 1024 * 1024;
const SINGLE_MAX = 64 * MB;
const CHUNK = 10 * MB;

// Files up to 64 MB go in one piece. Bigger ones go in 10 MB chunks; the trailing bytes join the last.
export function chunkPlan(size) {
  if (size <= SINGLE_MAX) return { chunkSize: size, count: 1 };
  return { chunkSize: CHUNK, count: Math.floor(size / CHUNK) };
}

export function tiktokAdapter({ clientKey, clientSecret, refreshToken, tokenFile, base = 'https://open.tiktokapis.com', fetchImpl = fetch }) {
  async function currentRefresh() {
    if (!tokenFile) return refreshToken;
    try { return JSON.parse(await readFile(tokenFile, 'utf8')).refreshToken || refreshToken; } catch { return refreshToken; }
  }

  async function signIn() {
    const used = await currentRefresh();
    const res = await fetchImpl(`${base}/v2/oauth/token/`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_key: clientKey, client_secret: clientSecret, grant_type: 'refresh_token', refresh_token: used }).toString(),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.access_token) {
      throw new Error(`TikTok sign-in has expired or was refused (${json.error_description || json.error || res.status}). Connect TikTok again on the Mini.`);
    }
    // TikTok may hand back a new refresh token; the old one then stops working, so keep the new one.
    if (tokenFile && json.refresh_token && json.refresh_token !== used) {
      const tmp = `${tokenFile}.tmp`;
      await writeFile(tmp, JSON.stringify({ refreshToken: json.refresh_token }), { mode: 0o600 });
      await rename(tmp, tokenFile);
    }
    return json.access_token;
  }

  return {
    async publish({ media = [] }) {
      const videos = media.filter((m) => String(m.type).startsWith('video/'));
      if (videos.length !== 1 || media.length !== 1) throw new Error('TikTok needs a video. Add one MP4 or MOV to this post.');
      const [video] = videos;
      if (!video.bytes) throw new Error(`The video ${video.file ?? ''} is missing on the Mini`);
      const token = await signIn();
      const size = video.bytes.length;
      const { chunkSize, count } = chunkPlan(size);
      const init = await fetchImpl(`${base}/v2/post/publish/inbox/video/init/`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunkSize, total_chunk_count: count } }),
      });
      const json = await init.json().catch(() => ({}));
      if (!init.ok || json.error?.code !== 'ok' || !json.data?.upload_url) {
        throw new Error(`TikTok refused the upload: ${json.error?.message || json.error?.code || init.status}`);
      }
      for (let i = 0; i < count; i++) {
        const start = i * chunkSize;
        const end = i === count - 1 ? size - 1 : start + chunkSize - 1;
        const put = await fetchImpl(json.data.upload_url, {
          method: 'PUT',
          headers: { 'content-type': video.type, 'content-range': `bytes ${start}-${end}/${size}` },
          body: video.bytes.subarray(start, end + 1),
        });
        if (!put.ok) throw new Error(`TikTok stopped the upload at part ${i + 1} of ${count} (${put.status})`);
      }
      return { draft: true, publishId: json.data.publish_id };
    },
  };
}
