import { InputError } from './errors.js';
import { destinationsOf } from './destinations.js';

// Posting times are wall-clock times in Bianca's zone, per channel and weekday,
// like Buffer's posting schedule: { threads: { wed: ['18:30'], fri: ['12:00'] } }.
export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const ZONE = 'America/New_York';
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_PER_DAY = 12;

export const postingTimesOf = (data) => (data.postingTimes ??= {});

export function setPostingTimes(data, channel, schedule) {
  if (!destinationsOf(data).some((d) => d.id === channel)) throw new InputError(404, 'No such channel');
  if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule)) throw new InputError(400, 'Send times by day, like {"mon": ["09:00"]}');
  const clean = {};
  for (const [day, times] of Object.entries(schedule)) {
    if (!DAYS.includes(day)) throw new InputError(400, `Unknown day "${day}"; use ${DAYS.join(', ')}`);
    if (!Array.isArray(times) || !times.every((t) => typeof t === 'string' && HHMM.test(t))) {
      throw new InputError(400, 'Times must be HH:MM, like 09:00 or 18:30');
    }
    const sorted = [...new Set(times)].sort();
    if (sorted.length > MAX_PER_DAY) throw new InputError(400, `At most ${MAX_PER_DAY} times a day`);
    if (sorted.length) clean[day] = sorted;
  }
  const ordered = Object.fromEntries(DAYS.filter((d) => clean[d]).map((d) => [d, clean[d]]));
  const all = postingTimesOf(data);
  if (Object.keys(ordered).length) all[channel] = ordered; else delete all[channel];
  return ordered;
}

// Minutes the zone is ahead of UTC at a given instant.
function offsetMinutes(instant, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(instant).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return Math.round((asUtc - Math.floor(instant.getTime() / 60000) * 60000) / 60000);
}

// "2027-01-06" + "09:00" in the zone -> the real instant.
export function zonedTime(day, hhmm, timeZone = ZONE) {
  const [y, m, d] = day.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  let at = new Date(guess - offsetMinutes(new Date(guess), timeZone) * 60000);
  at = new Date(guess - offsetMinutes(at, timeZone) * 60000); // settle across a DST change
  return at;
}

const dayInZone = (instant, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);

export function nextSlots(schedule = {}, from, count, timeZone = ZONE) {
  const out = [];
  if (!Object.values(schedule).some((t) => t?.length)) return out;
  const start = dayInZone(from, timeZone);
  for (let i = 0; out.length < count && i < 7 * 60; i++) {
    const noon = new Date(Date.parse(`${start}T12:00:00Z`) + i * 86400000);
    const day = noon.toISOString().slice(0, 10);
    for (const t of schedule[DAYS[noon.getUTCDay()]] ?? []) {
      const at = zonedTime(day, t, timeZone);
      if (at > from) out.push(at);
      if (out.length === count) break;
    }
  }
  return out;
}

// Upcoming slots for a channel, each marked with the post already in it.
export function slotsFor(data, channel, from, count) {
  const taken = new Map(data.cuts.filter((c) => c.platform === channel && c.scheduledAt).map((c) => [c.scheduledAt, c.id]));
  return nextSlots(postingTimesOf(data)[channel], from, count).map((d) => {
    const at = d.toISOString();
    return taken.has(at) ? { at, cutId: taken.get(at) } : { at };
  });
}

export function nextFreeSlot(data, channel, from) {
  if (!postingTimesOf(data)[channel]) throw new InputError(409, 'Set posting times for this channel first (Settings)');
  const free = slotsFor(data, channel, from, 200).find((s) => !s.cutId);
  if (!free) throw new InputError(409, 'Every posting time in the next while is taken; add more posting times');
  return free.at;
}

// Dragging a post onto a day: keep its time of day if it had one, else the channel's
// first posting time that day, else 9:00 AM. Times are New York wall-clock.
export function timeForDay(data, cut, day) {
  if (cut.scheduledAt) {
    const hhmm = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(cut.scheduledAt));
    return zonedTime(day, hhmm);
  }
  const weekday = DAYS[new Date(`${day}T12:00:00Z`).getUTCDay()];
  const first = postingTimesOf(data)[cut.platform]?.[weekday]?.[0];
  return zonedTime(day, first ?? '09:00');
}
