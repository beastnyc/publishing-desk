import { randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { destinationsOf } from './destinations.js';
import { InputError } from './errors.js';
import { localDay } from './weeks.js';

export const PILLARS = ['The generalist problem', 'Building in the open', 'Taking back the web', 'Making stories'];
const KINDS = ['post', 'image', 'trending'];
export const DAILY_LIMITS = { own: 5, trending: 3 };
const bucket = (kind) => (kind === 'trending' ? 'trending' : 'own');

// Compare hashes so the check takes the same time whatever the key is.
export function keyMatches(given, expected) {
  if (!expected) return false;
  const h = (s) => createHash('sha256').update(String(s)).digest();
  return timingSafeEqual(h(given), h(expected));
}

const ideasOf = (data) => (data.ideas ??= []);

function httpsOrNull(url) {
  if (url === undefined || url === null || url === '') return null;
  let parsed;
  try { parsed = new URL(url); } catch { /* handled below */ }
  if (!parsed || parsed.protocol !== 'https:') throw new InputError(400, 'Source links must be https:// URLs');
  return parsed.href;
}

export function addIdea(data, body = {}, now) {
  const { kind, text, imageIdea = '', pillar = '', destination = null, source = {}, dedupeKey = null } = body;
  if (!KINDS.includes(kind)) throw new InputError(400, `kind must be one of ${KINDS.join(', ')}`);
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean || clean.length > 1000) throw new InputError(400, 'text must be 1 to 1000 characters');
  if (pillar && !PILLARS.includes(pillar)) throw new InputError(400, 'pillar must be one of the four pillars');
  if (destination !== null && !destinationsOf(data).some((d) => d.id === destination)) {
    throw new InputError(400, 'destination is not on the list');
  }
  const ideas = ideasOf(data);
  if (dedupeKey && ideas.some((i) => i.dedupeKey === dedupeKey)) {
    throw new InputError(409, 'This idea was already added');
  }
  const today = localDay(now);
  const b = bucket(kind);
  const todays = ideas.filter((i) => localDay(new Date(i.createdAt)) === today && bucket(i.kind) === b).length;
  if (todays >= DAILY_LIMITS[b]) throw new InputError(429, `Today's limit of ${DAILY_LIMITS[b]} ${b} ideas is reached`);
  const idea = {
    id: randomUUID(), kind, text: clean, imageIdea: String(imageIdea).trim(), pillar, destination,
    source: { label: String(source.label ?? ''), url: httpsOrNull(source.url), private: source.private === true },
    dedupeKey: dedupeKey ? String(dedupeKey) : null,
    status: 'new', usedInWeek: null, createdAt: now.toISOString(),
  };
  ideas.push(idea);
  return idea;
}

// Bianca's own ideas, typed on the board: no key, no daily limit, saved straight away.
export function addOwnIdea(data, { text, imageIdea = '', pillar = '', destination = null } = {}, now) {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean || clean.length > 1000) throw new InputError(400, 'Write the idea first (up to 1000 characters)');
  if (pillar && !PILLARS.includes(pillar)) throw new InputError(400, 'pillar must be one of the four pillars');
  if (destination !== null && !destinationsOf(data).some((d) => d.id === destination)) throw new InputError(400, 'destination is not on the list');
  const idea = {
    id: randomUUID(), kind: 'post', text: clean, imageIdea: String(imageIdea).trim(), pillar, destination,
    source: { label: 'Bianca', url: null, private: false }, dedupeKey: null, author: 'bianca',
    status: 'kept', usedInWeek: null, createdAt: now.toISOString(),
  };
  ideasOf(data).push(idea);
  return idea;
}

export function listIdeas(data, status) {
  return ideasOf(data).filter((i) => !status || i.status === status)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function find(data, id) {
  const idea = ideasOf(data).find((i) => i.id === id);
  if (!idea) throw new InputError(404, 'No such idea');
  return idea;
}

export function setIdeaStatus(data, id, { status } = {}) {
  const idea = find(data, id);
  if (!['new', 'kept', 'drafting', 'dismissed'].includes(status)) throw new InputError(400, 'status must be new, kept, drafting or dismissed');
  idea.status = status;
  idea.usedInWeek = null;
  return idea;
}

export function useIdea(data, id, { weekOf } = {}) {
  const idea = find(data, id);
  if (!data.weeks.some((w) => w.weekOf === weekOf)) throw new InputError(404, 'Plan that week first');
  idea.status = 'used';
  idea.usedInWeek = weekOf;
  return idea;
}

export const ideasForWeek = (data, weekOf) => ideasOf(data).filter((i) => i.usedInWeek === weekOf);
