import { InputError } from './errors.js';

export const PLATFORMS = ['instagram', 'threads', 'bluesky', 'tiktok', 'substack', 'github'];

const DEFAULTS = [
  ['instagram', 'Instagram', 'Carousel of 5 to 7 pink note cards, or one photo plus caption', 'https://www.instagram.com/biancaeast_/'],
  ['threads', 'Threads', 'Two or three lines pulled from the anchor', null],
  ['bluesky', 'Bluesky', 'Same lines as Threads, with link card', null],
  ['tiktok', 'TikTok', '30 to 60 second talking video, or a screen recording', null],
  ['substack', 'Substack', 'The whole piece as the letter, plus a short intro', 'https://biancaeast.substack.com/'],
  ['github', 'GitHub', 'Only for build pieces: README or release notes', 'https://github.com/beastnyc'],
].map(([id, name, format, url]) => ({ id, name, format, url, weekly: true, active: true }))
  .concat([
    ['myhyperfix', 'My Hyperfix', 'https://myhyperfix.org/'],
    ['polyversatility-studies', 'Polyversatility Studies', null],
    ['manyfold', 'Manyfold', null],
    ['matcha-goblin', 'Matcha Goblin', null],
    ['cherry-sauce', 'Cherry Sauce', null],
    ['east-autism-foundation', 'East Autism Foundation', null],
  ].map(([id, name, url]) => ({ id, name, format: 'Post or update on the site', url, weekly: false, active: true })));

// Older data files have no destinations list; give them the defaults.
// Each channel also says which platform it is on (a site is 'site'), its brand and handle.
export function destinationsOf(data) {
  if (!Array.isArray(data.destinations) || data.destinations.length === 0) {
    data.destinations = structuredClone(DEFAULTS);
  }
  for (const d of data.destinations) {
    d.platform ??= PLATFORMS.includes(d.id) ? d.id : 'site';
    d.brandId ??= null;
    d.handle ??= null;
  }
  return data.destinations;
}

const PLATFORM_NAMES = { instagram: 'Instagram', threads: 'Threads', bluesky: 'Bluesky', tiktok: 'TikTok', substack: 'Substack', github: 'GitHub' };

function checkBrandId(brandId) {
  if (brandId === null) return null;
  if (typeof brandId !== 'string' || !brandId.trim()) throw new InputError(400, 'Pick a brand');
  return brandId.trim();
}

// A brand's own account on a platform. Not added to every week: post to it from New post.
export function addChannel(data, { brandId, platform, handle } = {}) {
  if (!PLATFORMS.includes(platform)) throw new InputError(400, `Platform must be one of: ${PLATFORMS.join(', ')}`);
  const brand = checkBrandId(brandId ?? '');
  const h = typeof handle === 'string' ? handle.trim() : '';
  if (!h || !slug(h)) throw new InputError(400, 'A channel needs a handle, such as @name');
  const list = destinationsOf(data);
  const id = `${platform}-${slug(h)}`;
  if (list.some((d) => d.id === id)) throw new InputError(409, `${PLATFORM_NAMES[platform]} ${h} is already a channel`);
  const ch = { id, name: PLATFORM_NAMES[platform], platform, handle: h, brandId: brand, format: '', url: null, weekly: false, active: true };
  list.push(ch);
  return ch;
}

const slug = (name) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function checkUrl(url) {
  if (url === null || url === '') return null;
  let parsed;
  try { parsed = new URL(url); } catch { /* handled below */ }
  if (!parsed || parsed.protocol !== 'https:') throw new InputError(400, 'Links must be https:// URLs');
  return parsed.href;
}

export function addDestination(data, { name, url = null, format = '' } = {}) {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean || !slug(clean)) throw new InputError(400, 'A site needs a name');
  const list = destinationsOf(data);
  const id = slug(clean);
  if (list.some((d) => d.id === id)) throw new InputError(409, `${clean} is already on the list`);
  const dest = { id, name: clean, format: String(format) || 'Post or update on the site', url: checkUrl(url), weekly: false, active: true, platform: 'site', brandId: null, handle: null };
  list.push(dest);
  return dest;
}

export function editDestination(data, id, changes = {}) {
  const dest = destinationsOf(data).find((d) => d.id === id);
  if (!dest) throw new InputError(404, 'No such destination');
  if ('name' in changes) {
    const name = String(changes.name).trim();
    if (!name) throw new InputError(400, 'A site needs a name');
    dest.name = name;
  }
  if ('url' in changes) dest.url = checkUrl(changes.url);
  if ('format' in changes) dest.format = String(changes.format);
  if ('brandId' in changes) dest.brandId = checkBrandId(changes.brandId);
  if ('handle' in changes) dest.handle = String(changes.handle ?? '').trim() || null;
  if ('active' in changes) {
    if (typeof changes.active !== 'boolean') throw new InputError(400, 'active must be true or false');
    dest.active = changes.active;
  }
  return dest;
}

export function activeDestination(data, id) {
  const dest = destinationsOf(data).find((d) => d.id === id && d.active);
  if (!dest) throw new InputError(400, 'That destination is not on the active list');
  return dest;
}
