// Which screen to show, from the address bar. Shared by the browser and the tests.
const VIEWS = new Set(['week', 'ideas', 'check', 'sites']);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parseRoute(hash) {
  const [head, rest = null] = hash.replace(/^#/, '').split(/\/(.*)/s);
  if (head === 'cut' && rest) return { view: 'cut', week: null, cutId: rest };
  if (DAY.test(head)) return { view: 'week', week: head, cutId: null }; // old #<monday> links
  if (VIEWS.has(head)) return { view: head, week: head === 'week' && rest && DAY.test(rest) ? rest : null, cutId: null };
  return { view: 'week', week: null, cutId: null };
}

export const weekHref = (monday) => `#week/${monday}`;

export function weekSummary(cuts) {
  const live = cuts.filter((c) => c.status !== 'skipped');
  const skipped = cuts.length - live.length;
  if (!cuts.length) return { text: 'No platforms yet', done: 0, total: 0 };
  const done = live.filter((c) => c.status === 'approved' || c.status === 'posted').length;
  const posted = live.filter((c) => c.status === 'posted').length;
  const parts = [`${done} of ${live.length} approved`, `${posted} posted`];
  if (skipped) parts.push(`${skipped} skipped`);
  return { text: parts.join(' · '), done, total: live.length };
}

// This week's posts, grouped by where each one stands (the queue tabs).
const GROUPS = [
  ['draft', 'Needs writing or your yes'],
  ['approved', 'Approved, ready to post'],
  ['posted', 'Published'],
  ['skipped', 'Skipped this week'],
];

export function groupCuts(cuts) {
  return GROUPS.map(([key, label]) => ({ key, label, cuts: cuts.filter((c) => c.status === key) }))
    .filter((g) => g.cuts.length);
}

export function preview(text, max = 100) {
  const line = String(text ?? '').trim().split('\n')[0].trim();
  if (!line) return 'Nothing written yet';
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

// Queue tabs, in the order a post moves. Always shown, even at 0, so you can see where things are.
const TABS = [['draft', 'Drafts'], ['approved', 'Approved'], ['scheduled', 'Scheduled'], ['posted', 'Published'], ['skipped', 'Skipped']];
// Which tab a post sits in: an approved post with a time is Scheduled.
export const tabOf = (cut) => (cut.status === 'approved' && cut.scheduledAt ? 'scheduled' : cut.status);
export function queueTabs(cuts) {
  return TABS.map(([key, label]) => ({ key, label, count: cuts.filter((c) => tabOf(c) === key).length }));
}

// What the preview card looks like, per channel.
const KINDS = { instagram: 'square', threads: 'short', bluesky: 'short', tiktok: 'video', substack: 'letter', github: 'repo' };
export const previewKind = (platform) => KINDS[platform] ?? 'site';

// Character limits, so a preview can warn before you approve.
export const PREVIEW_LIMITS = { threads: 500, bluesky: 300, instagram: 2200, tiktok: 4000 };

// The week calendar, in New York time like the rest of the Desk.
const TZ = 'America/New_York';
const dayOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso));
const timeOf = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

const whenOf = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

export function weekDays(monday) {
  const start = new Date(`${monday}T12:00:00Z`);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start.getTime() + i * 86_400_000);
    const date = d.toISOString().slice(0, 10);
    const label = `${d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })} ${d.getUTCDate()}`;
    return { date, label };
  });
}

export function placeOnCalendar(monday, cuts) {
  const days = weekDays(monday).map((d) => ({ ...d, cuts: [] }));
  const unscheduled = [];
  const elsewhere = [];
  for (const cut of cuts) {
    if (cut.status === 'skipped') continue;
    const at = cut.status === 'posted' ? cut.postedAt : cut.scheduledAt;
    const day = at && days.find((d) => d.date === dayOf(at));
    if (day) day.cuts.push({ ...cut, time: timeOf(at) });
    else if (at) elsewhere.push({ ...cut, when: whenOf(at) });
    else unscheduled.push(cut);
  }
  for (const d of days) d.cuts.sort((a, b) => (a.status === 'posted' ? a.postedAt : a.scheduledAt).localeCompare(b.status === 'posted' ? b.postedAt : b.scheduledAt));
  return { days, unscheduled, elsewhere };
}

// Substack has no publishing API: open a new post in the publication's own editor instead.
export function substackEditorUrl(link) {
  try {
    const u = new URL(link);
    if (u.protocol !== 'https:') return null;
    return `${u.origin}/publish/post?type=newsletter`;
  } catch { return null; }
}
