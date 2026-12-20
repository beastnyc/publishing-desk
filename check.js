import { InputError } from './weeks.js';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function findWeek(data, weekOf) {
  const week = data.weeks.find((w) => w.weekOf === weekOf);
  if (!week) throw new InputError(404, 'No such week');
  return week;
}

export function checkFor(data, weekOf, today) {
  const week = findWeek(data, weekOf);
  const saved = data.checks.find((c) => c.weekOf === weekOf);
  const month = today.slice(0, 7);
  return {
    weekOf,
    anchorShipped: week.anchorShipped,
    bestCutId: saved?.bestCutId ?? null,
    notes: saved?.notes ?? '',
    checkedAt: saved?.checkedAt ?? null,
    unmarkedApproved: data.cuts.filter((c) => c.weekOf === weekOf && c.status === 'approved'),
    monthlyDue: data.monthly.some((m) => m.month === month) ? null : month,
  };
}

export function saveCheck(data, weekOf, { anchorShipped, bestCutId = null, notes = '' } = {}, now) {
  const week = findWeek(data, weekOf);
  if (typeof anchorShipped !== 'boolean') throw new InputError(400, 'anchorShipped must be true or false');
  if (bestCutId !== null && !data.cuts.some((c) => c.id === bestCutId && c.weekOf === weekOf)) {
    throw new InputError(400, 'The best cut must be one of this week\'s cuts');
  }
  const record = { weekOf, bestCutId, notes: String(notes), checkedAt: now.toISOString() };
  const i = data.checks.findIndex((c) => c.weekOf === weekOf);
  if (i === -1) data.checks.push(record); else data.checks[i] = record;
  week.anchorShipped = anchorShipped;
  return { ...record, anchorShipped };
}

const count = (n) => Number.isInteger(n) && n >= 0;

export function saveMonthly(data, month, { substackSubscribers, siteVisits } = {}) {
  if (!MONTH.test(month)) throw new InputError(400, 'Month must be YYYY-MM');
  if (!count(substackSubscribers) || !count(siteVisits)) {
    throw new InputError(400, 'Numbers must be whole numbers, zero or more');
  }
  const record = { month, substackSubscribers, siteVisits };
  const i = data.monthly.findIndex((m) => m.month === month);
  if (i === -1) data.monthly.push(record); else data.monthly[i] = record;
  data.monthly.sort((a, b) => a.month.localeCompare(b.month));
  return record;
}
