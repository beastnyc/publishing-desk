// Which screen to show, from the address bar. Shared by the browser and the tests.
const VIEWS = new Set(['home', 'week', 'ideas', 'check', 'sites']);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parseRoute(hash) {
  const [head, rest = null] = hash.replace(/^#/, '').split(/\/(.*)/s);
  if (head === 'cut' && rest) return { view: 'cut', week: null, cutId: rest };
  if (DAY.test(head)) return { view: 'week', week: head, cutId: null }; // old #<monday> links
  if (VIEWS.has(head)) return { view: head, week: head === 'week' && rest && DAY.test(rest) ? rest : null, cutId: null };
  return { view: 'home', week: null, cutId: null };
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

// ---- Posting times and the Publish list ----
const WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DAY_CHOICES = [['every', 'Every day'], ['weekdays', 'Weekdays'], ['weekends', 'Weekends'],
  ['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
export const DAY_SHORT = { sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat' };

export function expandDays(choice) {
  if (choice === 'every') return [...WEEK];
  if (choice === 'weekdays') return WEEK.slice(1, 6);
  if (choice === 'weekends') return ['sun', 'sat'];
  return WEEK.includes(choice) ? [choice] : [];
}

export const clock = (d) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })
  .format(d).replace(/\u202f/g, ' ');

// Upcoming posting-time slots (per channel) plus anything scheduled off-slot, by day.
export function publishList(slotsByChannel, cuts, now = new Date()) {
  const byId = new Map(cuts.map((c) => [c.id, c]));
  const items = [];
  const seen = new Set();
  for (const [channel, slots] of Object.entries(slotsByChannel)) {
    for (const s of slots) {
      const cut = s.cutId ? byId.get(s.cutId) ?? null : null;
      if (cut) seen.add(cut.id);
      items.push({ at: s.at, channel, cut });
    }
  }
  for (const c of cuts) {
    if (c.scheduledAt && !seen.has(c.id) && new Date(c.scheduledAt) > now) items.push({ at: c.scheduledAt, channel: c.platform, cut: c });
  }
  items.sort((a, b) => a.at.localeCompare(b.at) || a.channel.localeCompare(b.channel));
  const today = dayOf(now);
  const tomorrow = dayOf(new Date(now.getTime() + 86400000));
  const days = [];
  for (const it of items) {
    const d = new Date(it.at);
    const key = dayOf(d);
    let day = days.at(-1);
    if (!day || day.key !== key) {
      const label = key === today ? 'Today' : key === tomorrow ? 'Tomorrow'
        : new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric' }).format(d);
      days.push(day = { key, label, items: [] });
    }
    day.items.push({ ...it, time: clock(d) });
  }
  return days.map(({ label, items: list }) => ({ label, items: list }));
}

// The New post window: character count against each picked channel's limit.
export function composerChecks(text, channels, kindOf = (id) => id) {
  const count = [...String(text ?? '')].length;
  return channels.map((channel) => {
    const limit = PREVIEW_LIMITS[kindOf(channel)] ?? null;
    return { channel, count, limit, over: limit !== null && count > limit };
  });
}

// ---- Month calendar ----
const whenPosted = (c) => (c.status === 'posted' ? c.postedAt : c.scheduledAt);
export function monthGrid(month, cuts) {
  const first = new Date(`${month}-01T12:00:00Z`);
  const back = (first.getUTCDay() + 6) % 7; // days since Monday
  const start = new Date(first.getTime() - back * 86_400_000);
  const weeks = [];
  for (let w = 0; w < 6; w++) {
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = new Date(start.getTime() + (w * 7 + i) * 86_400_000).toISOString().slice(0, 10);
      return { date, day: Number(date.slice(8)), inMonth: date.startsWith(month), cuts: [] };
    });
    if (w > 0 && !days[0].inMonth) break;
    weeks.push(days);
  }
  const byDate = new Map(weeks.flat().map((d) => [d.date, d]));
  for (const c of cuts) {
    const at = c.status !== 'skipped' && whenPosted(c);
    const day = at && byDate.get(dayOf(at));
    if (day) day.cuts.push({ ...c, time: timeOf(at).replace(/\u202f/g, ' ') });
  }
  for (const d of byDate.values()) d.cuts.sort((a, b) => whenPosted(a).localeCompare(whenPosted(b)));
  const label = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return { label, weeks };
}

export function shiftMonth(month, n) {
  const d = new Date(`${month}-15T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}

// ---- Ideas board (Create) ----
const IDEA_COLUMNS = [['new', 'New ideas'], ['kept', 'Saved'], ['drafting', 'Drafting'], ['used', 'Used']];
export const ideaColumns = (ideas) => IDEA_COLUMNS.map(([key, label]) => ({ key, label, ideas: ideas.filter((i) => i.status === key) }));

// ---- Templates ----
export function blanksIn(body) {
  const out = [];
  for (const m of String(body).matchAll(/\[([^\]\n]{1,40})\]/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

// ---- Brands: channels grouped under the brand they belong to ----
export const channelLabel = (d) => (d.handle ? `${d.name} · ${d.handle}` : d.name);

// Your own channels (no brand set) sit under your personal brand. Sites with no brand only
// show when they have posts; a channel whose brand PR Desk no longer lists is never hidden.
export function brandGroups(destinations, brands, cuts) {
  const live = destinations.filter((d) => d.active);
  const scheduled = (id) => cuts.filter((c) => c.platform === id && c.status === 'approved' && c.scheduledAt).length;
  const row = (d) => ({ id: d.id, platform: d.platform, label: d.handle ?? d.name, scheduled: scheduled(d.id) });
  const known = new Set(brands.map((b) => b.id));
  const personal = brands.find((b) => b.kind === 'personal') ?? null;
  const own = live.filter((d) => d.brandId === null && d.platform !== 'site');
  const group = (id, name, channels) => ({
    id, name, initial: id ? name.trim().charAt(0).toUpperCase() : '·',
    channels: channels.map(row), scheduled: channels.reduce((n, d) => n + scheduled(d.id), 0),
  });
  const groups = [];
  if (!personal && own.length) groups.push(group('', 'Your channels', own));
  for (const b of [...brands].sort((x, y) => (x === personal ? -1 : y === personal ? 1 : 0))) {
    groups.push(group(b.id, b.name, [...(b === personal ? own : []), ...live.filter((d) => d.brandId === b.id)]));
  }
  const other = live.filter((d) => (d.brandId !== null && !known.has(d.brandId))
    || (d.brandId === null && d.platform === 'site' && cuts.some((c) => c.platform === d.id)));
  if (other.length) groups.push(group(null, other.every((d) => d.platform === 'site') ? 'Other sites' : 'Other channels', other));
  return groups;
}

// focus is '' (everything), 'brand:<id>' or 'channel:<id>'. Returns the channel ids to show, or null for all.
export function focusSet(groups, focus) {
  const [kind, id] = String(focus ?? '').split(/:(.*)/s);
  if (kind === 'channel' && groups.some((g) => g.channels.some((c) => c.id === id))) return new Set([id]);
  const g = kind === 'brand' ? groups.find((x) => String(x.id) === id) : null;
  return g ? new Set(g.channels.map((c) => c.id)) : null;
}

// ---- Events and seasons from PR Desk ----
export function seasonMarks(date, seasons) {
  return {
    during: seasons.filter((s) => s.start <= date && date <= s.end).map((s) => s.name),
    draftBy: seasons.filter((s) => s.draftBy === date).map((s) => s.name),
  };
}

// Seasons to get ahead on: draft-by within 8 weeks of this week, and not over yet.
export function seasonsComingUp(seasons, weekOf, weeks = 8) {
  const until = new Date(Date.parse(`${weekOf}T12:00:00Z`) + weeks * 7 * 86_400_000).toISOString().slice(0, 10);
  return seasons.filter((s) => s.draftBy <= until && s.end >= weekOf).sort((a, b) => a.draftBy.localeCompare(b.draftBy));
}

// A brand sees its own seasons plus the ones for every brand (no brandIds). null = all.
export function seasonsForBrand(seasons, brandId) {
  return brandId ? seasons.filter((s) => !s.brandIds?.length || s.brandIds.includes(brandId)) : seasons;
}

// ---- Home ----
const mondayBefore = (monday) => new Date(Date.parse(`${monday}T12:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);

// Weeks in a row with something published. This week only counts once it has a post.
export function weekStreak(weeks, thisWeekOf) {
  const published = new Map(weeks.map((w) => [w.weekOf, w.published]));
  let week = published.get(thisWeekOf) > 0 ? thisWeekOf : mondayBefore(thisWeekOf);
  let n = 0;
  while (published.get(week) > 0) { n += 1; week = mondayBefore(week); }
  return n;
}

// This week's posts that are scheduled or published, out of everything planned.
export function postingGoal(cuts) {
  const live = cuts.filter((c) => c.status !== 'skipped');
  const done = live.filter((c) => c.status === 'posted' || (c.status === 'approved' && c.scheduledAt)).length;
  return { done, total: live.length, pct: live.length ? Math.round((done / live.length) * 100) : 0 };
}

// The next three days that have posting times; an open time is a place to create a post.
export function upNext(days, count = 3) {
  return days.filter((d) => d.items.length).slice(0, count)
    .map((d) => ({ label: d.label, items: d.items.map((it) => ({ ...it, open: !it.cut })) }));
}
