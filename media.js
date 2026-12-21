// Images or a video attached to a post. Files live in data/media on the Mini, next to the data file, outside git.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { InputError } from './errors.js';

export const MAX_BYTES = 8 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 250 * 1024 * 1024;
const MAX_PER_POST = 4;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov' };
const SAFE = /^[a-z0-9-]+\.(png|jpg|webp|gif|mp4|mov)$/;
export const isVideo = (m) => String(m?.type ?? '').startsWith('video/');

// Trust the bytes, not the label.
export function sniff(buf) {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.length > 6 && buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.length > 12 && buf.toString('latin1', 4, 8) === 'ftyp') return buf.toString('latin1', 8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  return null;
}

export async function readBody(req, limit = MAX_VIDEO_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new InputError(413, 'Videos can be up to 250 MB and images up to 8 MB');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

// A post carries up to 4 images, or exactly one video.
export function checkMix(existing, type) {
  if (existing.some(isVideo) || (existing.length && type.startsWith('video/'))) {
    throw new InputError(409, 'A post can have up to 4 images or one video, not both');
  }
  if (existing.length >= MAX_PER_POST) throw new InputError(409, 'A post can have up to 4 images');
}

export function mediaStore(dir) {
  const fileFor = (name) => {
    if (!SAFE.test(name)) return null;
    return path.join(dir, name);
  };
  return {
    async add(cut, buf, { alt = '' } = {}) {
      const type = sniff(buf);
      if (!type) throw new InputError(415, 'That file is not a PNG, JPEG, WebP or GIF image, or an MP4 or MOV video');
      if (!type.startsWith('video/') && buf.length > MAX_BYTES) throw new InputError(413, 'Images can be up to 8 MB');
      checkMix(cut.media ?? [], type);
      if (cut.status === 'posted') throw new InputError(409, 'This post is already published');
      const file = `${cut.id.replace(/[^a-z0-9-]/gi, '').toLowerCase()}-${randomUUID().slice(0, 8)}.${EXT[type]}`;
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, file), buf);
      return { file, type, alt: String(alt).slice(0, 1000) };
    },
    async remove(name) { const f = fileFor(name); if (f) await rm(f, { force: true }); },
    path: fileFor,
    async read(name) {
      const f = fileFor(name);
      if (!f) return null;
      try { return await readFile(f); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
    },
    typeOf: (name) => Object.entries(EXT).find(([, e]) => name.endsWith(`.${e}`))?.[0] ?? 'application/octet-stream',
  };
}
