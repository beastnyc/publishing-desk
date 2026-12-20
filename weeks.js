import { randomUUID } from 'node:crypto';
import { activeDestination, destinationsOf } from './destinations.js';
import { InputError } from './errors.js';

export { PLATFORMS } from './destinations.js';
export { InputError } from './errors.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const toDate = (iso) => new Date(`${iso}T12:00:00Z`);
const toIso = (d) => d.toISOString().slice(0, 10);

export const isIsoDay = (s) => typeof s === 'string' && ISO.test(s) && toIso(toDate(s)) === s;

export function mondayOf(iso) {
  const d = toDate(iso);
  const back = (d.getUTCDay() + 6) % 7; // Monday = 0
  return toIso(new Date(d.getTime() - back * DAY_MS));
}

export const shiftWeeks = (weekOf, n) => toIso(new Date(toDate(weekOf).getTime() + n * 7 * DAY_MS));

// Bianca's local calendar day, so a Sunday-night check doesn't jump to Monday in UTC.
export function localDay(date, timeZone = 'America/New_York') {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function boardFor(data, weekOf) {
  return {
    weekOf,
    prev: shiftWeeks(weekOf, -1),
    next: shiftWeeks(weekOf, 1),
    week: data.weeks.find((w) => w.weekOf === weekOf) ?? null,
    cuts: data.cuts.filter((c) => c.weekOf === weekOf).sort((a, b) => rank(a) - rank(b)),
    destinations: destinationsOf(data),
    ideas: (data.ideas ?? []).filter((i) => i.usedInWeek === weekOf),
  };
  function rank(cut) {
    const i = destinationsOf(data).findIndex((d) => d.id === cut.platform);
    return i === -1 ? Infinity : i;
  }
}


export function createWeek(data, { weekOf, pillar = '', anchorTitle = '' } = {}) {
  if (!isIsoDay(weekOf) || mondayOf(weekOf) !== weekOf) {
    throw new InputError(400, 'weekOf must be a Monday, as YYYY-MM-DD');
  }
  if (data.weeks.some((w) => w.weekOf === weekOf)) {
    throw new InputError(409, `The week of ${weekOf} already exists`);
  }
  data.weeks.push({
    weekOf, pillar: String(pillar), anchorTitle: String(anchorTitle),
    anchorWritingHomeId: null, anchorUrl: null, anchorShipped: false,
  });
  for (const dest of destinationsOf(data).filter((d) => d.weekly && d.active)) {
    data.cuts.push(newCut(weekOf, dest));
  }
  return boardFor(data, weekOf);
}

function newCut(weekOf, dest) {
  return {
    id: randomUUID(), weekOf, platform: dest.id, format: dest.format, text: '',
    draftedBy: 'bianca', status: 'draft',
    approvedFingerprint: null, approvedAt: null, postedUrl: null, postedAt: null,
  };
}

export function addCutToWeek(data, weekOf, { destination } = {}) {
  if (!data.weeks.some((w) => w.weekOf === weekOf)) throw new InputError(404, 'No such week');
  const dest = activeDestination(data, destination);
  if (data.cuts.some((c) => c.weekOf === weekOf && c.platform === dest.id)) {
    throw new InputError(409, `${dest.name} already has a card this week`);
  }
  const cut = newCut(weekOf, dest);
  data.cuts.push(cut);
  return cut;
}
