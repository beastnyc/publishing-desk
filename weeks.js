import { randomUUID } from 'node:crypto';

export const PLATFORMS = ['instagram', 'threads', 'bluesky', 'tiktok', 'substack', 'github'];

export const FORMATS = {
  instagram: 'Carousel of 5 to 7 pink note cards, or one photo plus caption',
  threads: 'Two or three lines pulled from the anchor',
  bluesky: 'Same lines as Threads, with link card',
  tiktok: '30 to 60 second talking video, or a screen recording',
  substack: 'The whole piece as the letter, plus a short intro',
  github: 'Only for build pieces: README or release notes',
};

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
    cuts: data.cuts.filter((c) => c.weekOf === weekOf)
      .sort((a, b) => PLATFORMS.indexOf(a.platform) - PLATFORMS.indexOf(b.platform)),
  };
}

export class InputError extends Error {
  constructor(status, message) { super(message); this.status = status; }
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
  for (const platform of PLATFORMS) {
    data.cuts.push({
      id: randomUUID(), weekOf, platform, format: FORMATS[platform], text: '',
      draftedBy: 'bianca', status: 'draft',
      approvedFingerprint: null, approvedAt: null, postedUrl: null, postedAt: null,
    });
  }
  return boardFor(data, weekOf);
}
