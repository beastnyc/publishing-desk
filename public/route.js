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
const TABS = [['draft', 'Drafts'], ['approved', 'Approved'], ['posted', 'Published'], ['skipped', 'Skipped']];
export function queueTabs(cuts) {
  return TABS.map(([key, label]) => ({ key, label, count: cuts.filter((c) => c.status === key).length }));
}

// What the preview card looks like, per channel.
const KINDS = { instagram: 'square', threads: 'short', bluesky: 'short', tiktok: 'video', substack: 'letter', github: 'repo' };
export const previewKind = (platform) => KINDS[platform] ?? 'site';

// Character limits, so a preview can warn before you approve.
export const PREVIEW_LIMITS = { threads: 500, bluesky: 300, instagram: 2200, tiktok: 4000 };
