// Instagram fetches each photo from a link, so the Desk lends it one: the photo is uploaded to
// Bianca's private Cloudflare R2 bucket, Instagram gets a signed link that works for one hour,
// and the photo is deleted as soon as the post is done. The bucket itself never goes public.
// Keys are entered on Connect accounts, kept in data/photo-link.json (owner-only), never sent back.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFile, writeFile, rename, chmod, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { InputError } from './errors.js';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const amzDate = (now) => now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

// AWS Signature Version 4, which R2's S3 API uses.
function sign({ secretAccessKey, region, method, url, query, headers, payloadHash, now }) {
  const u = new URL(url);
  const date = amzDate(now);
  const scope = `${date.slice(0, 8)}/${region}/s3/aws4_request`;
  const all = { host: u.host, ...headers };
  const names = Object.keys(all).map((k) => k.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
  const canonicalUri = u.pathname.split('/').map((p) => enc(decodeURIComponent(p))).join('/');
  const canonicalQuery = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(query[k])}`).join('&');
  const canonical = [method, canonicalUri, canonicalQuery, names.map((n) => `${n}:${lower[n]}\n`).join(''), names.join(';'), payloadHash].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', date, scope, sha256(canonical)].join('\n');
  let key = hmac(`AWS4${secretAccessKey}`, date.slice(0, 8));
  for (const part of [region, 's3', 'aws4_request']) key = hmac(key, part);
  return { signature: createHmac('sha256', key).update(toSign).digest('hex'), scope, date, signedHeaders: names.join(';') };
}

export function presignUrl({ accessKeyId, secretAccessKey, region = 'auto', method = 'GET', url, expires = 3600, now = new Date() }) {
  const date = amzDate(now);
  const scope = `${date.slice(0, 8)}/${region}/s3/aws4_request`;
  const query = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${accessKeyId}/${scope}`, 'X-Amz-Date': date, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': 'host' };
  const { signature } = sign({ secretAccessKey, region, method, url, query, headers: {}, payloadHash: 'UNSIGNED-PAYLOAD', now });
  const qs = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(query[k])}`).join('&');
  return `${url}?${qs}&X-Amz-Signature=${signature}`;
}

export function signHeaders({ accessKeyId, secretAccessKey, region = 'auto', method, url, headers = {}, payloadHash, now = new Date() }) {
  const date = amzDate(now);
  const h = { ...headers, 'x-amz-content-sha256': payloadHash, 'x-amz-date': date };
  const { signature, scope, signedHeaders } = sign({ secretAccessKey, region, method, url, query: {}, headers: h, payloadHash, now });
  return { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` };
}

const TEST_JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');

export function createPhotoLinks({ dir, fetchImpl = fetch, now = () => new Date() }) {
  const file = path.join(dir, 'photo-link.json');
  let keys = null;
  const ready = readFile(file, 'utf8').then((t) => { keys = JSON.parse(t); }).catch(() => {});

  const objectUrl = (k, key) => `https://${k.accountId}.r2.cloudflarestorage.com/${k.bucket}/${key}`;
  async function r2(k, method, key, body) {
    const url = objectUrl(k, key);
    const headers = signHeaders({ ...k, method, url, headers: body ? { 'content-type': 'image/jpeg' } : {}, payloadHash: sha256(body ?? ''), now: now() });
    let res;
    try { res = await fetchImpl(url, { method, headers, body, signal: AbortSignal.timeout(30_000) }); } catch { throw new InputError(502, 'Could not reach Cloudflare from the Mini. Try again in a minute.'); }
    if (!res.ok) throw new InputError(400, `Cloudflare said: ${(await res.text().catch(() => '')).match(/<Code>([^<]+)<\/Code>/)?.[1] ?? res.status}`);
  }
  const lend = (k, key) => presignUrl({ ...k, url: objectUrl(k, key), expires: 3600, now: now() });

  async function save(k) {
    await mkdir(dir, { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(k, null, 2) + '\n', { mode: 0o600 });
    await chmod(temp, 0o600);
    await rename(temp, file);
  }

  async function roundTrip(k) {
    const key = `instagram/desk-test-${randomBytes(8).toString('hex')}.jpg`;
    await r2(k, 'PUT', key, TEST_JPEG);
    try {
      let res;
      try { res = await fetchImpl(lend(k, key), { signal: AbortSignal.timeout(30_000) }); } catch { throw new InputError(502, 'Could not read the test photo back from Cloudflare.'); }
      const got = res.ok ? Buffer.from(await res.arrayBuffer()) : null;
      if (!got?.equals(TEST_JPEG)) throw new InputError(400, `The test photo didn't come back through its link (${res.status}).`);
    } finally {
      await r2(k, 'DELETE', key).catch(() => {});
    }
  }

  const status = async () => { await ready; return keys ? { connected: true, bucket: keys.bucket, checkedAt: keys.checkedAt ?? null } : { connected: false, bucket: null, checkedAt: null }; };

  async function connect(body = {}) {
    const k = Object.fromEntries(['accountId', 'bucket', 'accessKeyId', 'secretAccessKey'].map((f) => [f, String(body[f] ?? '').trim()]));
    if (!/^[a-z0-9]{3,64}$/i.test(k.accountId)) throw new InputError(400, 'Paste the Account ID from the R2 overview page (letters and numbers only).');
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(k.bucket)) throw new InputError(400, 'Enter the bucket name exactly as you made it, like desk-photos.');
    if (k.accessKeyId.length < 16 || /\s/.test(k.accessKeyId)) throw new InputError(400, 'Paste the whole Access Key ID.');
    if (k.secretAccessKey.length < 20 || /\s/.test(k.secretAccessKey)) throw new InputError(400, 'Paste the whole Secret Access Key.');
    try {
      await roundTrip(k);
    } catch (err) {
      console.warn(`photo link: not connected: ${err.message}`);
      throw err;
    }
    keys = { ...k, connectedAt: now().toISOString(), checkedAt: now().toISOString() };
    await save(keys);
    return status();
  }

  async function check() {
    await ready;
    if (!keys) return status();
    await roundTrip(keys);
    keys.checkedAt = now().toISOString();
    await save(keys);
    return status();
  }

  async function disconnect() {
    await rm(file, { force: true });
    keys = null;
    return status();
  }

  // What the Instagram publisher borrows a link from.
  const link = {
    get ready() { return Boolean(keys); },
    async share(m) {
      if (!keys) throw new Error('Instagram\'s photo link isn\'t set up yet, so this wasn\'t posted.');
      const k = keys;
      const key = `instagram/${randomBytes(16).toString('hex')}.jpg`;
      await r2(k, 'PUT', key, Buffer.from(m.bytes));
      return { url: lend(k, key), remove: () => r2(k, 'DELETE', key) };
    },
  };

  return { ready, status, connect, check, disconnect, link };
}
