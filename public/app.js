import { weekStreak, postingGoal, upNext, seasonMarks, seasonsComingUp, seasonsForBrand, brandGroups, focusSet, channelLabel, parseRoute, weekHref, weekSummary, queueTabs, tabOf, previewKind, preview, PREVIEW_LIMITS, placeOnCalendar, substackEditorUrl, publishList, expandDays, DAY_CHOICES, DAY_SHORT, composerChecks, monthGrid, shiftMonth, ideaColumns, blanksIn } from './route.js';

const $ = (id) => document.getElementById(id);
const destOf = (id) => board?.destinations?.find((d) => d.id === id);
const nameOf = (id) => { const d = destOf(id); return d ? channelLabel(d) : id; };
const kindOf = (id) => destOf(id)?.platform ?? id;
// 'site' is already a card class, so site dots use 'web'.
const dotOf = (id) => (kindOf(id) === 'site' ? 'web' : kindOf(id));
const STATUS = { draft: 'Draft', approved: 'Approved', posted: 'Posted', skipped: 'Skipped' };
let board = null;
// Brands come from PR Desk; focus narrows every screen to one brand or one channel.
let brands = [];
let focus = localStorage.getItem('pd-focus') ?? '';
const groups = () => brandGroups(board?.destinations ?? [], brands, board?.allCuts ?? []);
const inFocus = () => focusSet(groups(), focus);
function setBoard(next) {
  board = next;
  board.allCuts = next.cuts;
  const only = inFocus();
  board.cuts = only ? next.cuts.filter((c) => only.has(c.platform)) : next.cuts;
}
// Add or replace posts in the full list, then re-apply the focus.
function putCuts(list) {
  const all = new Map(board.allCuts.map((c) => [c.id, c]));
  for (const c of list) all.set(c.id, c);
  setBoard({ ...board, cuts: [...all.values()] });
}
function setFocus(next) {
  focus = focus === next ? '' : next;
  localStorage.setItem('pd-focus', focus);
  setBoard({ ...board, cuts: board.allCuts });
  if (route.view !== 'week' && route.view !== 'check') location.hash = weekHref(board.weekOf);
  render();
  if (range === 'month') loadMonth();
}
// Events and seasons from PR Desk (accepted windows only). Nothing shows if PR Desk is down.
let seasons = [];
let seasonsRange = null;
const shiftDay = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
async function loadSeasons(around) {
  if (seasonsRange && around >= shiftDay(seasonsRange.from, 60) && around <= shiftDay(seasonsRange.to, -120)) return;
  const range = { from: shiftDay(around, -90), to: shiftDay(around, 450) };
  const res = await fetch(`/api/seasons?from=${range.from}&to=${range.to}`).catch(() => null);
  if (!res?.ok) return;
  seasons = (await res.json()).seasons;
  seasonsRange = range;
  if (board) render();
}
function focusBrand() {
  const personal = brands.find((b) => b.kind === 'personal')?.id ?? null;
  const [kind, id] = focus.split(/:(.*)/s);
  if (kind === 'brand') return id && id !== 'null' ? id : (id === '' ? personal : null);
  if (kind === 'channel') return destOf(id)?.brandId ?? personal;
  return null;
}
const shownSeasons = () => seasonsForBrand(seasons, focusBrand());
const shortDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
function seasonChips(date) {
  const m = seasonMarks(date, shownSeasons());
  return [...m.draftBy.map((n) => el('p', { className: 'draft-by', textContent: `Draft by · ${n}` })),
    ...m.during.map((n) => el('p', { className: 'season', textContent: n, title: n }))];
}
function renderComingUp() {
  const list = seasonsComingUp(shownSeasons(), board.weekOf);
  $('coming-up').hidden = !list.length;
  $('coming-up').replaceChildren(el('h3', { textContent: 'Get ahead' }), el('div', { className: 'strip' }, ...list.map((s) => {
    const late = s.draftBy < board.weekOf;
    return el('div', { className: `ahead${late ? ' late' : ''}` },
      el('strong', { textContent: s.name }),
      el('span', { textContent: `${shortDay(s.start)} to ${shortDay(s.end)}` }),
      el('span', { className: 'when', textContent: late ? `Draft by ${shortDay(s.draftBy)}, already passed` : `Draft posts by ${shortDay(s.draftBy)}` }),
      ...(s.sourceUrl ? [el('a', { href: s.sourceUrl, target: '_blank', rel: 'noopener noreferrer', textContent: 'Source' })] : []));
  })));
}

async function loadBrands() {
  const res = await fetch('/api/brands').catch(() => null);
  if (res?.ok) brands = (await res.json()).brands;
  if (board) { setBoard({ ...board, cuts: board.allCuts }); render(); }
  if (typeof loadAccounts === 'function') loadAccounts();
}
let route = parseRoute(location.hash);
let weekRef = route.week || 'current';

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// A short "Saved" note in the corner, so every save shows it worked.
let toastTimer = null;
function notify(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

async function load(week = weekRef) {
  showError('');
  const res = await fetch(`/api/weeks/${encodeURIComponent(week)}`);
  const body = await res.json();
  if (!res.ok) return showError(body.error);
  setBoard(body);
  render();
  loadSeasons(body.weekOf);
}

// One screen at a time: the address bar says which.
function show() {
  route = parseRoute(location.hash);
  showError('');
  const view = route.view;
  for (const section of document.querySelectorAll('main > section[data-view]')) section.hidden = section.dataset.view !== view;
  const exact = [...document.querySelectorAll('#sidebar a[data-view]')].some((l) => l.getAttribute('href') === location.hash && l.getAttribute('href').includes('/'));
  for (const link of document.querySelectorAll('#sidebar a[data-view]')) {
    const href = link.getAttribute('href');
    const on = link.dataset.view === view && (exact ? href === location.hash : !href.includes('/'));
    link.classList.toggle('on', on);
    if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
  if (!board) return;
  renderChannels();
  if (view === 'cut') renderCutDetail();
  if (view === 'check') loadCheck();
  if (view === 'home') renderHome();
  if (location.hash === '#sites/accounts') setTimeout(() => $('connect-accounts').scrollIntoView({ block: 'start' }), 0);
  else window.scrollTo(0, 0);
}

function renderChannels() {
  $('channel-list').replaceChildren(...groups().map((g) => {
    const key = `brand:${g.id}`;
    const head = el('button', { type: 'button', className: `bhead${focus === key ? ' on' : ''}` },
      el('span', { className: 'av', textContent: g.initial }), el('span', { className: 'bname', textContent: g.name }),
      el('span', { className: 'n', textContent: g.scheduled ? String(g.scheduled) : '' }));
    head.setAttribute('aria-pressed', String(focus === key));
    head.title = focus === key ? 'Show all brands' : `Show only ${g.name}`;
    head.addEventListener('click', () => setFocus(key));
    const rows = g.channels.map((c) => {
      const b = el('button', { type: 'button', className: `ch${focus === `channel:${c.id}` ? ' on' : ''}` },
        el('span', { className: `dot ${dotOf(c.id)}` }), el('span', { className: 'cname', textContent: c.label }),
        el('span', { className: 'n', textContent: c.scheduled ? String(c.scheduled) : '' }));
      b.setAttribute('aria-pressed', String(focus === `channel:${c.id}`));
      b.addEventListener('click', () => setFocus(`channel:${c.id}`));
      return b;
    });
    return el('div', { className: 'bgrp' }, head, ...rows);
  }));
}

$('new-post').addEventListener('click', (event) => {
  // With no week yet, plan the week first; otherwise open the New post window.
  if (!board?.week) { setTimeout(() => $('new-week').anchorTitle?.focus(), 0); return; }
  event.preventDefault();
  openComposer();
});

// ---- New post window: write once, pick channels, see each preview ----
const picked = new Set();
let composerIdea = null;
let fromMargot = false;
function openComposer(idea = null, channel = null) {
  picked.clear();
  composerIdea = idea;
  if (idea?.destination) picked.add(idea.destination);
  if (channel) picked.add(channel);
  $('composer-text').value = idea ? idea.text : '';
  fromMargot = false;
  $('margot-suggestion').hidden = true;
  $('composer-week').textContent = 'Goes into the week of ' + new Date(`${board.weekOf}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
  renderComposer();
  $('composer').showModal();
  $('composer-text').focus();
}
function renderComposer() {
  const only = inFocus();
  const channels = board.destinations.filter((d) => d.active && (!only || only.has(d.id) || picked.has(d.id)));
  $('composer-channels').replaceChildren(...channels.map((d) => {
    const b = el('button', { type: 'button' }, el('span', { className: `dot ${dotOf(d.id)}` }), channelLabel(d));
    b.setAttribute('aria-pressed', String(picked.has(d.id)));
    b.addEventListener('click', () => { if (picked.has(d.id)) picked.delete(d.id); else picked.add(d.id); renderComposer(); });
    return b;
  }));
  renderComposerPreviews();
}
function renderComposerPreviews() {
  const text = $('composer-text').value;
  const checks = composerChecks(text, [...picked], kindOf);
  // Too long for a channel: it can still be saved as a draft, but not approved or queued.
  const over = checks.filter((c) => c.over);
  // A template's [blanks] still in the text: save as a draft, but don't approve it yet.
  const blanks = blanksIn(text);
  for (const b of document.querySelectorAll('#composer [data-action="approve"], #composer [data-action="queue"]')) {
    b.disabled = over.length > 0 || blanks.length > 0;
    b.title = over.length ? `Too long for ${over.map((c) => nameOf(c.channel)).join(', ')}` : blanks.length ? `Fill in: ${blanks.join(', ')}` : '';
  }
  $('composer-counts').textContent = [blanks.length ? `Fill in the [blanks] before approving: ${blanks.join(', ')}` : '',
    checks.filter((c) => c.limit).map((c) => `${nameOf(c.channel)} ${c.count}/${c.limit}`).join(' · ')].filter(Boolean).join(' — ');
  $('composer-previews').replaceChildren(...(checks.length ? checks.map((c) => el('div', { className: `cprev${c.over ? ' over' : ''}` },
    el('p', { className: 'cprev-head' }, el('span', { className: `dot ${dotOf(c.channel)}` }), nameOf(c.channel),
      ...(c.over ? [el('span', { className: 'warn', textContent: `${c.count - c.limit} over` })] : [])),
    el('p', { className: text.trim() ? 'pv-text' : 'pv-text empty', textContent: text.trim() ? text : 'Your text shows here.' })))
    : [el('p', { className: 'hint', textContent: 'Pick one or more channels above.' })]));
}
$('composer-text').addEventListener('input', renderComposerPreviews);

// Ask Margot: her text is a suggestion shown under the box; "Use this" puts it in, labelled.
for (const b of document.querySelectorAll('#ask-margot [data-task]')) {
  b.addEventListener('click', async () => {
    const box = $('margot-suggestion');
    const channel = [...picked].sort((x, y) => (LIMIT_ORDER[x] ?? 9) - (LIMIT_ORDER[y] ?? 9))[0] ?? null;
    box.hidden = false;
    box.replaceChildren(el('p', { className: 'hint', textContent: 'Asking Margot…' }));
    const res = await fetch('/api/margot/suggest', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ task: b.dataset.task, text: $('composer-text').value, channel, ...(composerIdea?.id ? { ideaId: composerIdea.id } : {}) }) });
    const json = await res.json();
    if (!res.ok) { box.replaceChildren(el('p', { className: 'warn', textContent: json.error })); return; }
    const use = el('button', { type: 'button', className: 'primary', textContent: 'Use this' });
    use.addEventListener('click', () => { $('composer-text').value = json.text; fromMargot = true; box.hidden = true; renderComposerPreviews(); });
    const no = el('button', { type: 'button', textContent: 'No thanks' });
    no.addEventListener('click', () => { box.hidden = true; });
    box.replaceChildren(el('p', { className: 'by-margot', textContent: 'Margot suggests' }),
      el('p', { className: 'pv-text', textContent: json.text }),
      el('div', { className: 'actions' }, ...(b.dataset.task === 'hooks' ? [no] : [use, no])));
  });
}
// The tightest limit among the picked channels is the one Margot should fit.
const LIMIT_ORDER = { bluesky: 0, threads: 1, instagram: 2, tiktok: 3 };
for (const b of document.querySelectorAll('#composer [data-action]')) {
  b.addEventListener('click', async () => {
    showError('');
    const res = await fetch('/api/posts', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ weekOf: board.weekOf, text: $('composer-text').value, channels: [...picked], action: b.dataset.action, ...(composerIdea?.id ? { ideaId: composerIdea.id } : {}), ...(fromMargot ? { draftedBy: 'margot' } : {}) }),
    });
    const json = await res.json();
    if (!res.ok) { $('composer-counts').textContent = json.error; $('composer-counts').classList.add('err'); return; }
    $('composer-counts').classList.remove('err');
    putCuts(json);
    $('composer').close();
    if (composerIdea?.id) loadIdeas();
    render();
    if (mode === 'list') loadPublishList();
  });
}

function renderCutDetail() {
  const cut = board.cuts.find((c) => c.id === route.cutId);
  $('back').href = weekHref(board.weekOf);
  $('cut-detail').replaceChildren(cut ? cutDetail(cut) : el('p', { className: 'hint', textContent: 'That platform isn\'t in this week.' }));
}

function render() {
  const date = new Date(`${board.weekOf}T12:00:00Z`);
  $('week-label').textContent = 'Week of ' + date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  $('new-week').hidden = Boolean(board.week);
  $('anchor').replaceChildren();
  $('pillar-chip').hidden = !board.week;
  $('mode').hidden = !board.week;
  if (board.week) {
    $('pillar-chip').textContent = board.week.pillar;
    const sum = weekSummary(board.cuts);
    const bar = el('div', { className: 'bar' }, el('i', { style: `width:${sum.total ? Math.round((sum.done / sum.total) * 100) : 0}%` }));
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuenow', String(sum.done));
    bar.setAttribute('aria-valuemax', String(sum.total));
    $('anchor').append(
      el('h1', { textContent: board.week.anchorTitle || 'Anchor piece not named yet' }),
      el('p', { className: 'summary', textContent: sum.text }),
      bar,
    );
  }
  renderComingUp();
  renderMode();
  renderAddSite();
  renderSites();
  renderBrandChannels();
  renderPostingTimes();
  renderWeekIdeas();
  renderAnchorPick();
  renderChannels();
  renderFreshIdeas();
  $('check-empty').hidden = Boolean(board.week);
  $('check-form').hidden = !board.week;
  if (route.view === 'cut') renderCutDetail();
  if (route.view === 'check') loadCheck();
  if (route.view === 'home') renderHome();
}

let check = null;
async function loadInsights() {
  const only = inFocus();
  const res = await fetch('/api/insights' + (only ? `?channels=${encodeURIComponent([...only].join(','))}` : ''));
  if (!res.ok) return;
  const { totals: t, weeks, channels } = await res.json();
  const stat = (n, label, warn = false) => el('div', { className: `stat${warn && n ? ' warn-stat' : ''}` }, el('strong', { textContent: String(n) }), el('span', { textContent: label }));
  $('insight-stats').replaceChildren(
    stat(t.published, `published (${t.byDesk} by the Desk)`), stat(t.scheduled, 'scheduled'), stat(t.waiting, 'drafts waiting on you'),
    stat(t.failed, 'failed to post', true), stat(t.margotDrafts, 'drafted with Margot'), stat(t.ideasUsed, 'ideas used'), stat(t.anchorsShipped, 'anchor pieces shipped'));
  const label = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  $('insight-weeks').replaceChildren(
    el('tr', {}, ...['Week of', 'Planned', 'Approved', 'Published', 'Anchor', 'Best'].map((h) => el('th', { textContent: h }))),
    ...weeks.map((w) => el('tr', {},
      el('td', {}, el('a', { href: weekHref(w.weekOf), textContent: label(w.weekOf) })),
      el('td', { textContent: String(w.planned) }), el('td', { textContent: String(w.approved) }), el('td', { textContent: String(w.published) }),
      el('td', { textContent: w.anchorShipped ? 'Shipped' : '·' }), el('td', { textContent: w.best ? nameOf(w.best) : '·' }))));
  const max = Math.max(1, ...channels.map((c) => c.published));
  $('insight-channels').replaceChildren(...(channels.length ? channels.map((c) => el('div', { className: 'bar-row' },
    el('span', { className: 'bar-name' }, el('span', { className: `dot ${dotOf(c.channel)}` }), nameOf(c.channel)),
    el('span', { className: 'bar-track' }, el('i', { className: c.channel, style: `width:${(c.published / max) * 100}%` })),
    el('span', { className: 'bar-n', textContent: String(c.published) })))
    : [el('p', { className: 'hint', textContent: 'Nothing published yet.' })]));
}

async function loadCheck() {
  loadInsights();
  if (!board?.week) return;
  const res = await fetch(`/api/weeks/${board.weekOf}/check`);
  if (!res.ok) return;
  check = await res.json();
  const form = $('check-form');
  form.anchorShipped.checked = check.anchorShipped;
  form.notes.value = check.notes;
  form.bestCutId.replaceChildren(el('option', { value: '', textContent: 'Not sure yet' }),
    ...board.cuts.map((c) => el('option', { value: c.id, textContent: nameOf(c.platform), selected: c.id === check.bestCutId })));
  $('unmarked').replaceChildren(...(check.unmarkedApproved.length
    ? [el('p', { className: 'warn', textContent: 'Approved but not marked posted: '
        + check.unmarkedApproved.map((c) => nameOf(c.platform)).join(', ') })]
    : []));
  $('monthly').hidden = !check.monthlyDue;
  if (check.monthlyDue) {
    const label = new Date(`${check.monthlyDue}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    $('monthly').querySelector('legend').textContent = `Numbers for ${label}`;
  }
}

$('check-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  $('check-saved').hidden = true;
  const form = event.target;
  const res = await fetch(`/api/weeks/${board.weekOf}/check`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ anchorShipped: form.anchorShipped.checked, bestCutId: form.bestCutId.value || null, notes: form.notes.value }),
  });
  if (!res.ok) return showError((await res.json()).error);
  if (check?.monthlyDue && form.substackSubscribers.value !== '' && form.siteVisits.value !== '') {
    const m = await fetch(`/api/monthly/${check.monthlyDue}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ substackSubscribers: Number(form.substackSubscribers.value), siteVisits: Number(form.siteVisits.value) }),
    });
    if (!m.ok) return showError((await m.json()).error);
  }
  $('check-saved').textContent = 'Saved.';
  $('check-saved').hidden = false;
  loadCheck();
});

async function call(method, path, body) {
  showError('');
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok) { showError(json.error); return null; }
  putCuts([json]);
  render();
  return json;
}

let mode = 'calendar';
function renderMode() {
  for (const b of $('mode').querySelectorAll('button')) b.setAttribute('aria-selected', String(b.dataset.mode === mode));
  $('calendar-view').hidden = !board.week || mode !== 'calendar';
  $('queue-view').hidden = !board.week || mode !== 'queue';
  $('list-view').hidden = !board.week || mode !== 'list';
  if (!board.week) return;
  renderCalendar();
  renderQueue();
  if (mode === 'list') loadPublishList();
}

// ---- Publish list: upcoming posting times, filled or open, like Buffer's queue ----
let postingTimes = {};
let listChannel = 'all';
async function loadPostingTimes() {
  const res = await fetch('/api/posting-times');
  if (res.ok) postingTimes = await res.json();
}

async function loadPublishList() {
  await loadPostingTimes();
  const only = inFocus();
  const channels = Object.keys(postingTimes).filter((ch) => !only || only.has(ch));
  const slots = Object.fromEntries(await Promise.all(channels.map(async (ch) => {
    const res = await fetch(`/api/posting-times/${encodeURIComponent(ch)}/next?count=10`);
    return [ch, res.ok ? await res.json() : []];
  })));
  const picked = listChannel === 'all' ? slots : { [listChannel]: slots[listChannel] ?? [] };
  const cuts = listChannel === 'all' ? board.cuts : board.cuts.filter((c) => c.platform === listChannel);
  const filters = ['all', ...new Set([...channels, ...board.cuts.map((c) => c.platform)])];
  $('list-filter').replaceChildren(...filters.map((ch) => {
    const b = el('button', { type: 'button' }, ...(ch === 'all' ? [] : [el('span', { className: `dot ${dotOf(ch)}` })]), ch === 'all' ? 'All channels' : nameOf(ch));
    b.setAttribute('aria-pressed', String(ch === listChannel));
    b.addEventListener('click', () => { listChannel = ch; loadPublishList(); });
    return b;
  }));
  const days = publishList(picked, cuts, new Date());
  if (!days.length) {
    $('publish-list').replaceChildren(el('div', { className: 'empty-tab' },
      el('p', { textContent: channels.length ? 'Nothing coming up.' : 'No posting times yet.' }),
      el('a', { href: '#sites', className: 'btn', textContent: 'Set posting times' })));
    return;
  }
  $('publish-list').replaceChildren(...days.map((d) => el('section', { className: 'list-day' },
    el('h3', { textContent: d.label }),
    ...d.items.map((it) => (it.cut
      ? el('a', { className: 'slot filled', href: `#cut/${it.cut.id}` },
        el('span', { className: 'slot-time', textContent: it.time }),
        el('span', { className: `dot ${dotOf(it.channel)}` }),
        el('span', { className: 'slot-text', textContent: preview(it.cut.text, 120) || nameOf(it.channel) }),
        el('span', { className: 'slot-who', textContent: nameOf(it.channel) }))
      : el('div', { className: 'slot open' },
        el('span', { className: 'slot-time', textContent: it.time }),
        el('span', { className: `dot ${dotOf(it.channel)}` }),
        el('span', { className: 'slot-text', textContent: `Open slot for ${nameOf(it.channel)}` })))))));
}

const twelve = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
function renderPostingTimes() {
  const channels = board.destinations.filter((d) => d.active);
  $('posting-times').replaceChildren(...channels.map((d) => {
    const sched = postingTimes[d.id] ?? {};
    const save = async (next) => {
      showError('');
      const res = await fetch(`/api/posting-times/${encodeURIComponent(d.id)}`, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next),
      });
      const json = await res.json();
      if (!res.ok) return showError(json.error);
      if (Object.keys(json).length) postingTimes[d.id] = json; else delete postingTimes[d.id];
      renderPostingTimes();
      notify(`Saved posting times for ${channelLabel(d)}`);
    };
    const chips = Object.entries(sched).flatMap(([day, times]) => times.map((t) => {
      const x = el('button', { type: 'button', className: 'chip-x', textContent: '×' });
      x.setAttribute('aria-label', `Remove ${DAY_SHORT[day]} ${twelve(t)}`);
      x.addEventListener('click', () => save({ ...sched, [day]: sched[day].filter((v) => v !== t) }));
      return el('span', { className: 'time-chip' }, `${DAY_SHORT[day]} ${twelve(t)}`, x);
    }));
    const days = el('select', {}, ...DAY_CHOICES.map(([v, label]) => el('option', { value: v, textContent: label })));
    days.setAttribute('aria-label', `${d.name} days`);
    const time = el('input', { type: 'time', value: '09:00' });
    time.setAttribute('aria-label', `${d.name} time`);
    const add = el('button', { type: 'button', textContent: 'Add time' });
    add.addEventListener('click', () => {
      if (!time.value) return;
      const next = { ...sched };
      for (const day of expandDays(days.value)) next[day] = [...(next[day] ?? []), time.value];
      save(next);
    });
    return el('div', { className: 'times-row' },
      el('p', { className: 'times-name' }, el('span', { className: `dot ${dotOf(d.id)}` }), channelLabel(d)),
      el('div', { className: 'time-chips' }, ...(chips.length ? chips : [el('span', { className: 'hint', textContent: 'No times yet' })])),
      el('div', { className: 'times-add' }, days, time, add));
  }));
}

for (const b of $('mode').querySelectorAll('button')) b.addEventListener('click', () => { mode = b.dataset.mode; renderMode(); });


function chip(cut) {
  const name = nameOf(cut.platform);
  const a = el('a', { className: `chip-post ${tabOf(cut)}`, href: `#cut/${cut.id}`, draggable: cut.status === 'approved' },
    el('span', { className: `pv-icon ${cut.platform}`, textContent: name.slice(0, 1) }),
    el('span', { className: 'chip-body' },
      el('strong', { textContent: cut.time ? `${cut.time} · ${name}` : name }),
      el('span', { textContent: preview(cut.text, 60) })),
    el('span', { className: 'status', textContent: (cut.publishError ? '⚠ ' : '') + ({ scheduled: 'Scheduled', posted: 'Posted', approved: 'Approved', draft: 'Draft' }[tabOf(cut)] ?? '') }));
  if (cut.status === 'approved') a.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-cut', cut.id); e.dataTransfer.effectAllowed = 'move'; });
  return a;
}

// ---- Drag a post onto a day (or onto No date) ----
function dropZone(node, day) {
  node.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-cut')) { e.preventDefault(); node.classList.add('drop'); } });
  node.addEventListener('dragleave', () => node.classList.remove('drop'));
  node.addEventListener('drop', async (e) => {
    e.preventDefault();
    node.classList.remove('drop');
    const id = e.dataTransfer.getData('text/x-cut');
    if (!id) return;
    const moved = await moveCut(id, day);
    if (moved && range === 'month') loadMonth();
  });
  return node;
}
async function moveCut(id, day) {
  showError('');
  const res = await fetch(`/api/cuts/${encodeURIComponent(id)}/move`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ day }),
  });
  const json = await res.json();
  if (!res.ok) { showError(json.error); return null; }
  putCuts([json]);
  render();
  return json;
}

let range = 'week';
let month = null;
for (const b of $('range').querySelectorAll('button')) {
  b.addEventListener('click', () => { range = b.dataset.range; renderCalendar(); });
}
$('month-prev').addEventListener('click', () => { month = shiftMonth(month, -1); loadMonth(); });
$('month-next').addEventListener('click', () => { month = shiftMonth(month, 1); loadSeasons(`${month}-01`); loadMonth(); });

async function loadMonth() {
  const res = await fetch(`/api/calendar?month=${month}`);
  const only = inFocus();
  const cuts = (res.ok ? await res.json() : []).filter((c) => !only || only.has(c.platform));
  const grid = monthGrid(month, cuts);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  $('month-label').textContent = grid.label;
  $('month').replaceChildren(
    ...['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => el('p', { className: 'month-head', textContent: d })),
    ...grid.weeks.flat().map((d) => dropZone(el('div', { className: `mday${d.inMonth ? '' : ' out'}${d.date === today ? ' today' : ''}` },
      el('p', { className: 'mday-n', textContent: String(d.day) }),
      ...seasonChips(d.date),
      ...d.cuts.slice(0, 4).map((c) => {
        const a = el('a', { className: `mchip ${tabOf(c)}`, href: `#cut/${c.id}`, draggable: c.status === 'approved', title: preview(c.text, 120) },
          el('span', { className: `dot ${dotOf(c.platform)}` }), el('span', { textContent: `${c.time} ${nameOf(c.platform)}` }));
        if (c.status === 'approved') a.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/x-cut', c.id));
        return a;
      }),
      ...(d.cuts.length > 4 ? [el('p', { className: 'mmore', textContent: `+${d.cuts.length - 4} more` })] : [])), d.date)));
}

function renderCalendar() {
  for (const b of $('range').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.range === range));
  $('month-nav').hidden = range !== 'month';
  $('month').hidden = range !== 'month';
  const noDate = board.cuts.filter((c) => c.status === 'approved' && !c.scheduledAt);
  $('no-date').replaceChildren(el('p', { className: 'no-date-label', textContent: `No date (${noDate.length})` }),
    ...(noDate.length ? noDate.map(chip) : [el('span', { className: 'hint', textContent: 'Drop a post here to take it off the calendar.' })]));
  if (!$('no-date').dataset.zone) { dropZone($('no-date'), null); $('no-date').dataset.zone = '1'; }
  if (range === 'month') {
    $('calendar').hidden = true;
    $('unscheduled').hidden = true;
    month ??= board.weekOf.slice(0, 7);
    loadMonth();
    return;
  }
  const { days, unscheduled: rawUnscheduled, elsewhere } = placeOnCalendar(board.weekOf, board.cuts);
  // Approved posts with no date sit in the No date tray; drafts stay in the strip.
  const unscheduled = rawUnscheduled.filter((c) => c.status !== 'approved');
  $('unscheduled').hidden = unscheduled.length + elsewhere.length === 0;
  $('unscheduled').replaceChildren(
    ...(unscheduled.length ? [el('h3', { textContent: `Drafts not ready to schedule (${unscheduled.length})` }),
      el('div', { className: 'strip' }, ...unscheduled.map(chip))] : []),
    ...(elsewhere.length ? [el('h3', { textContent: `On other weeks (${elsewhere.length})` }),
      el('div', { className: 'strip' }, ...elsewhere.map((c) => chip({ ...c, time: c.when })))] : []));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  $('calendar').hidden = false;
  $('calendar').replaceChildren(...days.map((d) => dropZone(el('div', { className: `day${d.date === today ? ' today' : ''}` },
    el('p', { className: 'day-label', textContent: d.label }),
    ...seasonChips(d.date),
    ...(d.cuts.length ? d.cuts.map(chip) : [el('p', { className: 'day-empty', textContent: '·' })])), d.date)));
}

let tab = 'draft';
function renderQueue() {
  const tabs = queueTabs(board.cuts);
  // Open on the first tab with something in it, unless you picked one.
  if (!tabs.find((t) => t.key === tab)?.count && !tabPicked) tab = tabs.find((t) => t.count)?.key ?? 'draft';
  $('queue-tabs').replaceChildren(...tabs.map((t) => {
    const b = el('button', { type: 'button', role: 'tab' }, t.label, el('b', { textContent: String(t.count) }));
    b.setAttribute('aria-selected', String(t.key === tab));
    b.addEventListener('click', () => { tab = t.key; tabPicked = true; renderQueue(); });
    return b;
  }));
  const shown = board.cuts.filter((c) => tabOf(c) === tab);
  $('cuts').replaceChildren(...(shown.length ? shown.map(cutTile)
    : [el('li', { className: 'hint empty-tab', textContent: `Nothing ${tabs.find((t) => t.key === tab).label.toLowerCase()} this week.` })]));
}
let tabPicked = false;

function cutTile(cut) {
  const kind = previewKind(kindOf(cut.platform));
  const limit = PREVIEW_LIMITS[kindOf(cut.platform)];
  const over = limit && [...cut.text].length > limit;
  const name = nameOf(cut.platform);
  const body = cut.text.trim()
    ? el('span', { className: 'pv-text', textContent: kind === 'letter' || kind === 'repo' ? preview(cut.text, 160) : cut.text })
    : el('span', { className: 'pv-text empty', textContent: 'Nothing written yet. Open it to write, pull from Writing Home, or ask Margot.' });
  const vid = (cut.media ?? []).find(isVideo);
  const frame = {
    square: () => (cut.media?.length
      ? el('span', { className: 'pv-media square has-img' }, thumb(cut.media[0]),
        ...(cut.media.length > 1 ? [el('span', { className: 'pv-count', textContent: `1/${cut.media.length}` })] : []))
      : el('span', { className: 'pv-media square' }, el('span', { textContent: 'No image yet' }))),
    video: () => (vid
      ? el('span', { className: 'pv-media video has-video' }, thumb(vid))
      : el('span', { className: 'pv-media video' }, el('span', { textContent: '▶' }))),
    letter: () => el('span', { className: 'pv-letter' }, el('strong', { textContent: board.week?.anchorTitle || 'Letter' })),
    repo: () => el('span', { className: 'pv-repo', textContent: 'beastnyc / README' }),
    short: () => (cut.media?.length ? el('span', { className: 'pv-thumbs' }, ...cut.media.map(thumb)) : null),
    site: () => null,
  }[kind]();
  const link = el('a', { className: `cut pv ${kind} ${cut.status}`, href: `#cut/${cut.id}` },
    el('span', { className: 'pv-head' },
      el('span', { className: `pv-icon ${cut.platform}`, textContent: name.slice(0, 1) }),
      el('span', { className: 'pv-who' }, el('strong', { textContent: name }), el('span', { className: 'format', textContent: cut.format })),
      el('span', { className: 'status', textContent: (STATUS[cut.status] ?? cut.status) + (cut.draftedBy === 'margot' ? ' · by Margot' : '') })),
    ...(frame ? [frame] : []),
    body,
    ...(over ? [el('span', { className: 'warn', textContent: `${[...cut.text].length} of ${limit} characters: too long for ${name}` })] : []),
    ...(cut.publishError ? [el('span', { className: 'warn', textContent: cut.publishError })] : []),
    ...(cut.status === 'posted' && cut.postedUrl ? [el('span', { className: 'meta', textContent: 'Live: ' + cut.postedUrl })] : []),
  );
  return el('li', {}, link);
}

const isVideo = (m) => String(m?.type ?? '').startsWith('video/');
// A still for images; a silent, paused frame for videos (the post screen has the real player).
const thumb = (m) => (isVideo(m)
  ? el('video', { src: `/media/${m.file}#t=0.1`, muted: true, playsInline: true, preload: 'metadata', title: m.alt || 'Video' })
  : el('img', { src: `/media/${m.file}`, alt: m.alt || '' }));

function mediaBlock(cut) {
  const list = el('div', { className: 'media-list' }, ...(cut.media ?? []).map((m) => {
    const remove = el('button', { type: 'button', textContent: 'Remove', disabled: cut.status === 'posted' });
    remove.addEventListener('click', () => call('DELETE', `/api/cuts/${cut.id}/media/${encodeURIComponent(m.file)}`));
    return el('figure', { className: 'media-item' },
      isVideo(m)
        ? el('video', { src: `/media/${m.file}`, controls: true, playsInline: true, preload: 'metadata', title: m.alt || 'Video' })
        : el('img', { src: `/media/${m.file}`, alt: m.alt || '' }),
      el('figcaption', { textContent: m.alt ? `${isVideo(m) ? 'Caption' : 'Alt'}: ${m.alt}` : (isVideo(m) ? 'No description' : 'No alt text') }),
      ...(cut.status === 'posted' ? [] : [remove]));
  }));
  const items = cut.media ?? [];
  if (cut.status === 'posted' || items.length >= 4 || items.some(isVideo)) return list;
  const file = el('input', { type: 'file', accept: items.length ? 'image/png,image/jpeg,image/webp,image/gif' : 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/quicktime' });
  file.setAttribute('aria-label', items.length ? 'Add an image' : 'Add an image or video');
  const alt = el('input', { placeholder: 'Describe it (alt text)', autocomplete: 'off' });
  alt.setAttribute('aria-label', 'Alt text');
  const label = items.length ? 'Add image' : 'Add image or video';
  const add = el('button', { type: 'button', textContent: label });
  add.addEventListener('click', async () => {
    const f = file.files[0];
    if (!f) return showError('Choose an image or video first');
    showError('');
    add.disabled = true; add.textContent = f.type.startsWith('video/') ? 'Uploading video…' : 'Adding…';
    const res = await fetch(`/api/cuts/${cut.id}/media?alt=${encodeURIComponent(alt.value)}`, { method: 'POST', headers: { 'content-type': f.type || 'application/octet-stream' }, body: f });
    const json = await res.json();
    if (!res.ok) { showError(json.error); add.disabled = false; add.textContent = label; return; }
    putCuts([json]);
    render();
  });
  return el('div', { className: 'media-block' }, list, el('div', { className: 'posted-row media-add' }, file, alt, add),
    el('p', { className: 'hint', textContent: 'Up to 4 images, or one video (MP4 or MOV, up to 250 MB). Changing them after approving sends the post back to draft, so your yes always covers them too.' }));
}

const toLocalInput = (iso) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

function cutDetail(cut) {
  const text = el('textarea', { value: cut.text, rows: 5, disabled: cut.status === 'posted' });
  text.setAttribute('aria-label', `${nameOf(cut.platform)} text`);
  const save = el('button', { type: 'button', textContent: 'Save' });
  save.addEventListener('click', () => call('PATCH', `/api/cuts/${cut.id}`, { text: text.value }));

  const copy = el('button', { type: 'button', textContent: 'Copy' });
  copy.addEventListener('click', async () => {
    await navigator.clipboard.writeText(text.value);
    copy.textContent = 'Copied';
  });

  const actions = el('div', { className: 'actions' }, ...(cut.status === 'posted' ? [copy] : [save, copy]));
  if (cut.status === 'draft' || cut.status === 'skipped') {
    const approve = el('button', { type: 'button', textContent: 'Approve', className: 'primary' });
    approve.addEventListener('click', async () => {
      // Save first, so what gets approved is exactly what's in the box.
      if (text.value !== cut.text && !(await call('PATCH', `/api/cuts/${cut.id}`, { text: text.value }))) return;
      call('POST', `/api/cuts/${cut.id}/approve`);
    });
    actions.append(approve);
  }
  if (cut.status !== 'posted' && cut.status !== 'skipped') {
    const skip = el('button', { type: 'button', textContent: 'Skip this week' });
    skip.addEventListener('click', () => call('POST', `/api/cuts/${cut.id}/skip`));
    actions.append(skip);
  }

  if (cut.status !== 'posted') actions.append(pullButton(cut));
  const body = el('div', { className: 'cut-body' }, mediaBlock(cut), text, actions);
  if (cut.status === 'approved') {
    const when = el('input', { type: 'datetime-local', value: cut.scheduledAt ? toLocalInput(cut.scheduledAt) : '' });
    when.setAttribute('aria-label', 'When to post');
    const set = el('button', { type: 'button', className: 'primary', textContent: cut.scheduledAt ? 'Change time' : 'Schedule' });
    set.addEventListener('click', () => when.value
      ? call('POST', `/api/cuts/${cut.id}/schedule`, { at: new Date(when.value).toISOString() })
      : showError('Pick a day and time first'));
    const row = el('div', { className: 'posted-row schedule-row' }, when, set);
    if (!cut.scheduledAt) {
      const queue = el('button', { type: 'button', className: 'primary', textContent: 'Add to queue' });
      queue.addEventListener('click', () => call('POST', `/api/cuts/${cut.id}/queue`));
      set.className = '';
      row.prepend(queue);
    }
    if (cut.scheduledAt) {
      const off = el('button', { type: 'button', textContent: 'Unschedule' });
      off.addEventListener('click', () => call('POST', `/api/cuts/${cut.id}/schedule`, { at: null }));
      row.append(off);
    }
    const auto = (board.autoPublish ?? []).includes(cut.platform);
    const whenText = cut.scheduledAt && new Date(cut.scheduledAt).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
    const toDrafts = auto && cut.platform === 'tiktok';
    body.append(row, el('p', { className: 'hint', textContent: cut.scheduledAt
      ? (toDrafts ? `Goes to your TikTok drafts on ${whenText}. Then open TikTok to add the caption and post it.`
        : auto ? `Posts on its own on ${whenText}, exactly as approved.` : `Planned for ${whenText}. ${nameOf(cut.platform)} isn't connected for automatic posting yet, so post it yourself then and paste the link below.`)
      : (auto ? 'Pick when it should go out, or publish it now.' : 'Pick when it should go out. It shows on the calendar.') }));
    if (auto) {
      const nowLabel = toDrafts ? (cut.sentToDraftsAt ? 'Send to TikTok drafts again' : 'Send to TikTok drafts now') : `Publish to ${nameOf(cut.platform)} now`;
      const now = el('button', { type: 'button', className: 'primary', textContent: nowLabel });
      now.addEventListener('click', async () => {
        now.disabled = true; now.textContent = toDrafts ? 'Sending…' : 'Publishing…';
        showError('');
        const res = await fetch(`/api/cuts/${cut.id}/publish`, { method: 'POST' });
        const json = await res.json();
        const updated = res.ok ? json : json.cut;
        if (!res.ok) showError(json.error);
        if (updated) putCuts([updated]);
        render();
      });
      body.append(el('div', { className: 'actions' }, now));
    }
    if (cut.sentToDraftsAt) {
      const sentText = new Date(cut.sentToDraftsAt).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
      body.append(el('p', { className: 'note-ok', textContent: `In your TikTok drafts since ${sentText}. Open TikTok, tap the notification, paste the caption (Copy above), post it, then paste the link below.` }));
    }
    const editor = cut.platform === 'substack' && substackEditorUrl(board.destinations?.find((d) => d.id === 'substack')?.link);
    if (editor) {
      const open = el('button', { type: 'button', className: 'primary', textContent: 'Copy and open Substack' });
      open.addEventListener('click', async () => {
        // Open first, inside the tap, so Safari doesn't block the new tab; then copy.
        window.open(editor, '_blank', 'noopener');
        try { await navigator.clipboard.writeText(cut.text); open.textContent = 'Copied. Paste it into the new post'; }
        catch { showError('Couldn\'t copy. Use the Copy button, then paste into Substack.'); }
      });
      body.append(el('div', { className: 'actions' }, open),
        el('p', { className: 'hint', textContent: 'Substack has no way for apps to post, so this opens a new post in your Substack editor with the letter copied. Paste, press publish there, then paste the link below.' }));
    }
    const url = el('input', { type: 'url', placeholder: 'Paste the posted link', autocomplete: 'off' });
    url.setAttribute('aria-label', 'Posted link');
    const posted = el('button', { type: 'button', textContent: 'Mark posted', className: 'primary' });
    posted.addEventListener('click', () => call('POST', `/api/cuts/${cut.id}/posted`, { url: url.value }));
    body.append(el('div', { className: 'posted-row' }, url, posted));
  }
  if (cut.status === 'posted') {
    const link = el('a', { href: cut.postedUrl, textContent: 'View post', target: '_blank', rel: 'noopener' });
    body.append(el('p', { className: 'posted-row' }, link));
  }

  if (cut.publishError) body.prepend(el('p', { className: 'warn', textContent: cut.publishError }));
  if (cut.publishedBy === 'desk') body.append(el('p', { className: 'hint', textContent: 'Published by the Desk.' }));
  return el('article', { className: `cut detail ${cut.status}` },
    el('header', { className: 'detail-top' },
      el('h1', { textContent: nameOf(cut.platform) }),
      el('span', { className: 'status', textContent: STATUS[cut.status] ?? cut.status })),
    el('p', { className: 'format', textContent: cut.format }),
    ...(cut.draftedBy === 'margot' ? [el('span', { className: 'by-margot', textContent: 'Drafted by Margot' })] : []),
    body,
  );
}

$('prev').addEventListener('click', () => { location.hash = weekHref(board.prev); });
$('next').addEventListener('click', () => { location.hash = weekHref(board.next); });
window.addEventListener('hashchange', () => {
  const next = parseRoute(location.hash);
  // #week alone means the current week; #week/<monday> a given one. Other screens keep the week.
  const want = next.view === 'week' ? (next.week || 'current') : weekRef;
  if (want !== weekRef) { weekRef = want; show(); load(); } else show();
});

$('new-week').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const res = await fetch('/api/weeks', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ weekOf: board.weekOf, pillar: form.get('pillar'), anchorTitle: form.get('anchorTitle') }),
  });
  const body = await res.json();
  if (!res.ok) return showError(body.error);
  setBoard(body);
  render();
});

show();
loadPostingTimes().then(load);
loadIdeas();

function renderAddSite() {
  const taken = new Set(board.allCuts.map((c) => c.platform));
  const options = board.destinations.filter((d) => d.active && !taken.has(d.id));
  $('add-site').hidden = !board.week || options.length === 0;
  $('add-site').destination.replaceChildren(...options.map((d) => el('option', { value: d.id, textContent: d.name })));
}

$('add-site').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  const res = await fetch(`/api/weeks/${board.weekOf}/cuts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ destination: event.target.destination.value }),
  });
  const json = await res.json();
  if (!res.ok) return showError(json.error);
  putCuts([json]);
  render();
  location.hash = `#cut/${json.id}`;
});

function renderSites() {
  $('site-list').replaceChildren(...board.destinations.filter((d) => d.active).map((d) => {
    const name = el('input', { value: d.name, autocomplete: 'off' });
    name.setAttribute('aria-label', 'Name');
    const url = el('input', { type: 'url', value: d.url ?? '', placeholder: 'https://', autocomplete: 'off' });
    url.setAttribute('aria-label', `${d.name} link`);
    const format = el('input', { value: d.format, autocomplete: 'off' });
    format.setAttribute('aria-label', `${d.name} format note`);
    const save = el('button', { type: 'button', textContent: 'Save' });
    save.addEventListener('click', () => editSite(d.id, { name: name.value, url: url.value || null, format: format.value }));
    const remove = el('button', { type: 'button', textContent: 'Remove' });
    remove.addEventListener('click', () => editSite(d.id, { active: false }));
    return el('li', { className: 'site' },
      el('span', { className: 'kind', textContent: d.weekly ? 'Every week' : 'When added' }),
      name, url, format, el('div', { className: 'actions' }, save, remove));
  }));
}

function renderBrandChannels() {
  const form = $('new-channel');
  const pick = form.brandId;
  const current = pick.value;
  pick.replaceChildren(...brands.map((b) => el('option', { value: b.id, textContent: b.name })));
  if (current) pick.value = current;
  form.hidden = !brands.length;
  $('no-brands').hidden = Boolean(brands.length);
  const personal = brands.find((b) => b.kind === 'personal');
  $('brand-channels').replaceChildren(...groups().filter((g) => g.channels.length).map((g) => el('div', { className: 'brand-block' },
    el('h3', { textContent: g.name }),
    el('ul', {}, ...g.channels.map((c) => {
      const d = destOf(c.id);
      const move = el('select', {}, ...brands.map((b) => el('option', { value: b.id, textContent: b.name })));
      move.value = d.brandId ?? personal?.id ?? '';
      move.setAttribute('aria-label', `Brand for ${channelLabel(d)}`);
      move.disabled = !brands.length;
      move.addEventListener('change', () => editSite(d.id, { brandId: move.value }));
      return el('li', {}, el('span', { className: `dot ${dotOf(d.id)}` }), el('span', { className: 'cname', textContent: channelLabel(d) }), move);
    })))));
}

$('new-channel').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  const f = new FormData(event.target);
  const res = await fetch('/api/channels', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ brandId: f.get('brandId'), platform: f.get('platform'), handle: f.get('handle') }) });
  const json = await res.json();
  if (!res.ok) return showError(json.error);
  board.destinations = [...board.destinations, json];
  event.target.handle.value = '';
  render();
  notify(`Added ${channelLabel(json)}`);
});

async function editSite(id, changes) {
  showError('');
  const res = await fetch(`/api/destinations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(changes),
  });
  const json = await res.json();
  if (!res.ok) return showError(json.error);
  board.destinations = board.destinations.map((d) => (d.id === json.id ? json : d));
  render();
  notify(changes.active === false ? `Removed ${json.name}` : `Saved ${channelLabel(json)}`);
}

$('new-site').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  const form = event.target;
  const res = await fetch('/api/destinations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: form.siteName.value, url: form.siteUrl.value || null }),
  });
  const json = await res.json();
  if (!res.ok) return showError(json.error);
  board.destinations.push(json);
  form.reset();
  render();
  notify(`Added ${json.name}`);
});

const KIND = { post: 'Post idea', image: 'Image idea', trending: 'Trending' };
let ideas = [];

async function loadIdeas() {
  const res = await fetch('/api/ideas');
  if (!res.ok) return;
  ideas = (await res.json()).filter((i) => i.status !== 'dismissed');
  const fresh = ideas.filter((i) => i.status === 'new').length;
  $('ideas-count').textContent = fresh ? String(fresh) : '';
  renderFreshIdeas();
  renderIdeaBoard();
}

// Columns like Buffer's Ideas board. Dragging changes the status; Used comes from making a post.
function renderIdeaBoard() {
  $('idea-board').replaceChildren(...ideaColumns(ideas).map((col) => {
    const list = el('ul', { className: 'board-list' }, ...(col.ideas.length ? col.ideas.map(ideaCard)
      : [el('li', { className: 'hint board-empty', textContent: col.key === 'new' ? 'Margot\'s next ideas land here.' : 'Nothing here.' })]));
    const column = el('section', { className: `board-col ${col.key}` },
      el('h3', {}, col.label, el('b', { textContent: String(col.ideas.length) })), list);
    if (col.key !== 'used') {
      column.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-idea')) { e.preventDefault(); column.classList.add('drop'); } });
      column.addEventListener('dragleave', () => column.classList.remove('drop'));
      column.addEventListener('drop', async (e) => {
        e.preventDefault();
        column.classList.remove('drop');
        const id = e.dataTransfer.getData('text/x-idea');
        const idea = ideas.find((i) => i.id === id);
        if (!idea || idea.status === col.key || col.key === 'new') return;
        showError('');
        const r = await fetch(`/api/ideas/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: col.key }) });
        if (!r.ok) return showError((await r.json()).error);
        loadIdeas();
      });
    }
    return column;
  }));
}

// ---- Create tabs: Ideas | Templates ----
let createTab = 'ideas';
for (const b of document.querySelectorAll('#create-tabs [data-create]')) {
  b.addEventListener('click', () => {
    createTab = b.dataset.create;
    for (const x of document.querySelectorAll('#create-tabs [data-create]')) x.setAttribute('aria-selected', String(x === b));
    $('create-ideas').hidden = createTab !== 'ideas';
    $('create-templates').hidden = createTab !== 'templates';
    $('create-feeds').hidden = createTab !== 'feeds';
    if (createTab === 'templates') loadTemplates();
    if (createTab === 'feeds') loadFeeds();
  });
}

// ---- Feeds: read sites and Bluesky accounts she likes; save an item as an idea ----
let feeds = [];
let feedOpen = null;
async function loadFeeds() {
  const res = await fetch('/api/feeds');
  if (!res.ok) return;
  feeds = await res.json();
  if (!feeds.some((f) => f.id === feedOpen)) feedOpen = feeds[0]?.id ?? null;
  $('feed-list').replaceChildren(...(feeds.length ? feeds.map((f) => {
    const b = el('button', { type: 'button', textContent: f.name });
    b.setAttribute('aria-pressed', String(f.id === feedOpen));
    b.addEventListener('click', () => { feedOpen = f.id; loadFeeds(); });
    const x = el('button', { type: 'button', className: 'chip-x', textContent: '×' });
    x.setAttribute('aria-label', `Remove ${f.name}`);
    x.addEventListener('click', async () => { await fetch(`/api/feeds/${f.id}`, { method: 'DELETE' }); loadFeeds(); });
    return el('div', { className: 'feed-row' }, b, x);
  }) : [el('p', { className: 'hint', textContent: 'No feeds yet.' })]));
  if (!feedOpen) { $('feed-items').replaceChildren(); return; }
  $('feed-items').replaceChildren(el('p', { className: 'hint', textContent: 'Loading…' }));
  const r = await fetch(`/api/feeds/${feedOpen}/items`);
  const json = await r.json();
  if (!r.ok) { $('feed-items').replaceChildren(el('p', { className: 'warn', textContent: json.error })); return; }
  const id = feedOpen;
  $('feed-items').replaceChildren(...(json.items.length ? json.items.map((it) => {
    const save = el('button', { type: 'button', textContent: 'Save as idea' });
    save.addEventListener('click', async () => {
      const res2 = await fetch(`/api/feeds/${id}/save`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: it.title, link: it.link }) });
      if (!res2.ok) return showError((await res2.json()).error);
      save.textContent = 'Saved'; save.disabled = true;
      loadIdeas();
    });
    const title = it.link ? el('a', { href: it.link, target: '_blank', rel: 'noopener', textContent: it.title || it.link }) : el('span', { textContent: it.title });
    return el('article', { className: 'feed-item' },
      el('h3', {}, title),
      ...(it.summary ? [el('p', { className: 'meta', textContent: it.summary })] : []),
      el('div', { className: 'feed-foot' },
        el('span', { className: 'meta', textContent: it.date ? new Date(it.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '' }), save));
  }) : [el('p', { className: 'hint', textContent: 'Nothing in this feed yet.' })]));
}

$('new-feed').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  const f = event.target;
  const res = await fetch('/api/feeds', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: f.feedName.value, url: f.feedUrl.value }) });
  const json = await res.json();
  if (!res.ok) return showError(json.error);
  f.reset();
  feedOpen = json.id;
  loadFeeds();
});

async function loadTemplates() {
  const res = await fetch('/api/templates');
  if (!res.ok) return;
  const list = await res.json();
  $('template-grid').replaceChildren(...list.map((t) => {
    const use = el('button', { type: 'button', className: 'primary', textContent: 'Use template' });
    use.addEventListener('click', () => (board?.week ? openComposer({ text: t.body }) : showError('Plan this week first (Publish), then use a template.')));
    const buttons = [use];
    if (!t.builtin) {
      const del = el('button', { type: 'button', textContent: 'Delete' });
      del.addEventListener('click', async () => {
        const r = await fetch(`/api/templates/${encodeURIComponent(t.id)}`, { method: 'DELETE' });
        if (!r.ok) return showError((await r.json()).error);
        loadTemplates();
      });
      buttons.push(del);
    }
    return el('article', { className: `template${t.builtin ? '' : ' mine'}` },
      el('p', { className: 'kind', textContent: t.category }),
      el('h3', { textContent: t.name }),
      el('p', { className: 'template-body', textContent: t.body }),
      el('div', { className: 'actions' }, ...buttons));
  }));
}

$('new-template').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  const f = event.target;
  const res = await fetch('/api/templates', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: f.tplName.value, category: f.tplCategory.value || 'Mine', body: f.tplBody.value }) });
  const json = await res.json();
  if (!res.ok) return showError(json.error);
  f.reset();
  loadTemplates();
});

$('new-idea').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  const res = await fetch('/api/ideas/mine', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: event.target.ideaText.value }) });
  const json = await res.json();
  if (!res.ok) return showError(json.error);
  event.target.reset();
  loadIdeas();
});

function ideaBody(idea) {
  const parts = [
    el('span', { className: `kind ${idea.kind}`, textContent: KIND[idea.kind] ?? idea.kind }),
    el('p', { className: 'idea-text', textContent: idea.text }),
  ];
  if (idea.imageIdea) parts.push(el('p', { className: 'image-idea', textContent: `Image: ${idea.imageIdea}` }));
  const meta = [idea.pillar, idea.destination && nameOf(idea.destination)].filter(Boolean).join(' · ');
  if (meta) parts.push(el('p', { className: 'meta', textContent: meta }));
  const src = idea.source?.url
    ? el('a', { href: idea.source.url, textContent: idea.source.label || 'Source', target: '_blank', rel: 'noopener' })
    : el('span', { textContent: idea.source?.label || '' });
  const srcLine = el('p', { className: 'meta' }, 'From ', src);
  if (idea.source?.private) srcLine.append(' ', el('span', { className: 'private', textContent: 'Private source' }));
  parts.push(srcLine);
  return parts;
}

function ideaCard(idea) {
  const act = async (method, path, body) => {
    showError('');
    const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json();
    if (!res.ok) return showError(json.error);
    await loadIdeas();
    if (json.status === 'used') load();
  };
  const keep = el('button', { type: 'button', textContent: idea.status === 'kept' ? 'Kept' : 'Keep', disabled: idea.status === 'kept' });
  keep.addEventListener('click', () => act('PATCH', `/api/ideas/${idea.id}`, { status: 'kept' }));
  const dismiss = el('button', { type: 'button', textContent: 'Dismiss' });
  dismiss.addEventListener('click', () => act('PATCH', `/api/ideas/${idea.id}`, { status: 'dismissed' }));
  const make = el('button', { type: 'button', textContent: 'Make a post', className: 'primary' });
  make.addEventListener('click', () => (board?.week ? openComposer(idea) : showError('Plan this week first (Publish), then make a post from this idea.')));
  const buttons = idea.status === 'used' ? [] : idea.status === 'new' ? [make, keep, dismiss] : [make, dismiss];
  const card = el('li', { className: `idea ${idea.status}${idea.author === 'bianca' ? ' mine' : ''}`, draggable: idea.status !== 'used' },
    ...ideaBody(idea), ...(buttons.length ? [el('div', { className: 'actions' }, ...buttons)] : []));
  card.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/x-idea', idea.id));
  return card;
}

function renderFreshIdeas() {
  if (!board) return;
  const fresh = ideas.filter((i) => i.status === 'new').slice(0, 3);
  $('fresh-ideas').hidden = fresh.length === 0;
  $('fresh-ideas').querySelector('ul').replaceChildren(...fresh.map((i) => el('li', {},
    el('a', { className: 'idea tile', href: '#ideas' },
      el('strong', { textContent: i.text }),
      el('span', { className: 'meta', textContent: [KIND[i.kind] ?? i.kind, i.pillar].filter(Boolean).join(' · ') })))));
}

function renderWeekIdeas() {
  const list = board.ideas ?? [];
  $('week-ideas').hidden = list.length === 0;
  $('week-ideas').querySelector('ul').replaceChildren(...list.map((i) => el('li', { className: 'idea' }, ...ideaBody(i))));
}

let drafts = null;
async function loadDrafts({ quiet = false } = {}) {
  const res = await fetch('/api/writing-home/drafts');
  const json = await res.json();
  if (!res.ok) { drafts = null; if (!quiet) showError(json.error); return null; }
  drafts = json;
  return drafts;
}

const draftLabel = (d) => `${d.title} (${d.projectTitle})`;
const draftValue = (d) => `${d.project}/${d.card}`;
const splitRef = (v) => { const i = v.indexOf('/'); return { project: v.slice(0, i), card: v.slice(i + 1) }; };

function renderAnchorPick() {
  $('anchor-pick').hidden = !board.week || !drafts;
  if (!drafts) return;
  $('anchor-pick').piece.replaceChildren(...drafts.map((d) => el('option', {
    value: draftValue(d), textContent: draftLabel(d), selected: draftValue(d) === board.week?.anchorWritingHomeId,
  })));
}

$('anchor-pick').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  const res = await fetch(`/api/weeks/${board.weekOf}/anchor`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(splitRef(event.target.piece.value)),
  });
  const json = await res.json();
  if (!res.ok) return showError(json.error);
  setBoard(json);
  render();
});

function pullButton(cut) {
  const pull = el('button', { type: 'button', textContent: 'Pull from Writing Home' });
  pull.addEventListener('click', async () => {
    if (!drafts && !(await loadDrafts())) return;
    const pick = el('select', {}, ...drafts.map((d) => el('option', { value: draftValue(d), textContent: draftLabel(d) })));
    pick.setAttribute('aria-label', 'Writing Home piece');
    const go = el('button', { type: 'button', textContent: 'Pull', className: 'primary' });
    go.addEventListener('click', () => call('POST', `/api/cuts/${cut.id}/import`, splitRef(pick.value)));
    pull.replaceWith(el('span', { className: 'pull-row' }, pick, go));
  });
  return pull;
}

loadDrafts({ quiet: true }).then(() => { if (board) render(); });
loadBrands();

// ---- Home: streak, posting goal, up next, templates, get ahead, newest ideas ----
async function renderHome() {
  if (!board || route.view !== 'home') return;
  const goal = postingGoal(board.cuts);
  $('stat-goal').textContent = `${goal.pct}%`;
  $('stat-goal-label').firstChild.textContent = goal.total ? `Posting goal · ${goal.done} of ${goal.total}` : 'Posting goal';
  const only = inFocus();
  const [ins, tpl] = await Promise.all([
    fetch('/api/insights' + (only ? `?channels=${encodeURIComponent([...only].join(','))}` : '')).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('/api/templates').then((r) => (r.ok ? r.json() : [])).catch(() => []),
  ]);
  $('stat-streak').textContent = String(ins ? weekStreak(ins.weeks, board.weekOf) : 0);

  await loadPostingTimes();
  const channels = Object.keys(postingTimes).filter((ch) => (postingTimes[ch] ? Object.values(postingTimes[ch]).some((t) => t.length) : false) && (!only || only.has(ch)));
  const slots = Object.fromEntries(await Promise.all(channels.map(async (ch) => {
    const r = await fetch(`/api/posting-times/${encodeURIComponent(ch)}/next?count=6`);
    return [ch, r.ok ? await r.json() : []];
  })));
  const days = upNext(publishList(slots, board.cuts, new Date()));
  $('up-next').replaceChildren(...(days.length ? days.map((d) => el('div', { className: 'up-day' },
    el('p', { className: 'up-label', textContent: d.label }),
    ...d.items.map((it) => {
      if (!it.open) {
        return el('a', { className: 'up-post', href: `#cut/${it.cut.id}` }, el('span', { className: `dot ${dotOf(it.channel)}` }),
          el('span', { className: 'up-time', textContent: it.time }), el('span', { className: 'up-text', textContent: preview(it.cut.text, 90) || nameOf(it.channel) }));
      }
      const b = el('button', { type: 'button', className: 'up-open' }, el('span', { className: `dot ${dotOf(it.channel)}` }), `Create post · ${nameOf(it.channel)} · ${it.time}`);
      b.addEventListener('click', () => (board.week ? openComposer(null, it.channel) : (location.hash = '#week')));
      return b;
    })))
    : [el('div', { className: 'empty-tab' }, el('p', { textContent: 'No posting times yet.' }), el('a', { href: '#sites', className: 'btn', textContent: 'Set posting times' }))]));

  $('home-templates').replaceChildren(...tpl.slice(0, 4).map((t) => {
    const card = el('button', { type: 'button', className: 'home-template' },
      el('span', { className: 'kind', textContent: t.category }), el('strong', { textContent: t.name }), el('span', { className: 'template-body', textContent: preview(t.body, 80) }));
    card.addEventListener('click', () => (board.week ? openComposer({ text: t.body }) : showError('Plan this week first (Publish), then use a template.')));
    return card;
  }));

  const ahead = seasonsComingUp(shownSeasons(), board.weekOf, 26).slice(0, 3);
  $('home-ahead').replaceChildren(...(ahead.length ? ahead.map((x) => el('p', { className: 'home-line' },
    el('strong', { textContent: x.name }), el('span', { textContent: ` ${shortDay(x.start)} to ${shortDay(x.end)} · draft by ${shortDay(x.draftBy)}` })))
    : [el('p', { className: 'hint', textContent: 'No seasons coming up. Add them in PR Desk.' })]));

  const fresh = ideas.filter((i) => i.status === 'new' || i.status === 'saved').slice(0, 3);
  $('home-ideas').replaceChildren(...(fresh.length ? fresh.map((i) => el('a', { className: 'home-line', href: '#ideas' }, el('strong', { textContent: preview(i.text, 90) })))
    : [el('p', { className: 'hint', textContent: 'No new ideas right now.' })]));
}

// #ideas/templates opens the Templates tab.
function openCreateTabFromHash() {
  if (location.hash === '#ideas/templates') document.querySelector('#create-tabs [data-create="templates"]')?.click();
}
window.addEventListener('hashchange', openCreateTabFromHash);
openCreateTabFromHash();

// ---- Settings: Connect accounts ----
const ACCOUNT_INFO = {
  bluesky: ['Bluesky', 'Connect with an app password, right here.'],
  threads: ['Threads', 'Connect with a token from a Meta developer app, right here (steps below).'],
  tiktok: ['TikTok', 'Sends posts to your TikTok drafts to finish in the app. Needs a TikTok developer app, set up on the Mini.'],
  instagram: ['Instagram', 'Connect with a token from your Meta app, right here (steps below). Each post needs one JPEG photo.'],
  substack: ['Substack', 'Substack has no posting API. Use Copy and open Substack on the post instead.'],
};
async function loadAccounts() {
  const res = await fetch('/api/accounts').catch(() => null);
  if (!res?.ok) return;
  const list = await res.json();
  // Each brand connects its own account: the forms offer every channel that isn't connected yet.
  const brandName = (id) => brands.find((b) => b.id === id)?.name ?? id;
  const accountName = (a) => (a.channel ? `${ACCOUNT_INFO[a.platform][0]} · ${brandName(a.brandId)}${a.label ? ` (${a.label})` : ''}` : ACCOUNT_INFO[a.platform][0]);
  for (const platform of ['bluesky', 'threads', 'instagram']) {
    const open = list.filter((a) => a.platform === platform && !a.connected);
    const form = $(`connect-${platform}`);
    form.hidden = !open.length;
    form.channel.replaceChildren(...open.map((a) => el('option', { value: a.channel ?? platform, textContent: a.channel ? `${brandName(a.brandId)}${a.label ? ` (${a.label})` : ''}` : 'Your own account' })));
  }
  $('accounts').replaceChildren(...list.filter((a) => ACCOUNT_INFO[a.platform]).map((a) => {
    const key = a.channel ?? a.platform;
    const how = ACCOUNT_INFO[a.platform][1];
    const name = accountName(a);
    const state = el('span', { className: `pill ${a.connected ? 'on' : 'off'}`, textContent: a.connected ? 'Connected' : 'Not connected' });
    const lines = [el('p', { className: 'acct-head' }, el('span', { className: `dot ${a.platform}` }), el('strong', { textContent: name }), state)];
    if (a.connected) {
      lines.push(el('p', { className: 'connected-as', textContent: a.handle ? `Connected as @${a.handle}` : 'Connected' }));
      lines.push(el('p', { className: 'hint', textContent: [ a.source === 'mini' ? 'Set up on the Mini' : null,
        a.checkedAt ? `Checked ${new Date(a.checkedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}` : null].filter(Boolean).join(' · ') }));
      if (a.expiresAt) {
        lines.push(el('p', { className: 'hint', textContent: `Token good until ${new Date(a.expiresAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}. It renews itself every week.` }));
      }
      if (a.photoLinkReady === false) lines.push(el('p', { className: 'connect-status bad', textContent: 'Posting waits until the photo link is set up. Until then, post Instagram yourself.' }));
      if (a.renewError) lines.push(el('p', { className: 'connect-status bad', textContent: `Last renewal failed: ${a.renewError}. Paste a new token to fix it.` }));
      if (a.source === 'desk') {
        const test = el('button', { type: 'button', textContent: 'Test again' });
        test.addEventListener('click', async () => {
          test.disabled = true;
          const r = await accountCall('POST', `/api/accounts/${key}/check`);
          if (r) notify(`${name} still works as @${r.handle}. Nothing was posted.`);
          else test.disabled = false;
        });
        const off = el('button', { type: 'button', textContent: 'Disconnect' });
        off.addEventListener('click', async () => { if (await accountCall('DELETE', `/api/accounts/${key}`)) notify(`${name} disconnected. Nothing will post there.`); });
        lines.push(el('div', { className: 'actions' }, test, off));
      }
    } else {
      lines.push(el('p', { className: 'hint', textContent: how }));
    }
    return el('div', { className: 'acct' }, ...lines);
  }));
}
async function accountCall(method, url, body = null, statusId = 'connect-status') {
  showError('');
  const res = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  const json = res ? await res.json().catch(() => ({})) : {};
  if (!res?.ok) {
    const msg = `Not saved: ${json.error || 'could not reach Publishing Desk'}`;
    $(statusId).textContent = msg;
    $(statusId).className = 'connect-status bad';
    showError(msg);
    return null;
  }
  await loadAccounts();
  return json;
}
$('connect-bluesky').addEventListener('submit', async (event) => {
  event.preventDefault();
  const f = event.target;
  const button = f.querySelector('button[type=submit]');
  button.disabled = true;
  button.textContent = 'Testing…';
  $('connect-status').textContent = '';
  const ok = await accountCall('POST', `/api/accounts/${f.channel.value || 'bluesky'}`, { handle: f.handle.value, appPassword: f.appPassword.value });
  if (ok) notify(`Saved. Connected as @${ok.handle}. Nothing was posted.`);
  f.appPassword.value = '';
  button.disabled = false;
  button.textContent = 'Test and connect';
  if (ok) f.reset();
});
loadAccounts();
$('connect-threads').addEventListener('submit', async (event) => {
  event.preventDefault();
  const f = event.target;
  const button = f.querySelector('button[type=submit]');
  button.disabled = true;
  button.textContent = 'Testing…';
  $('threads-status').textContent = '';
  const ok = await accountCall('POST', `/api/accounts/${f.channel.value || 'threads'}`, { token: f.token.value, appSecret: f.appSecret.value }, 'threads-status');
  f.token.value = '';
  f.appSecret.value = '';
  button.disabled = false;
  button.textContent = 'Test and connect';
  if (ok) notify(`Saved. Connected as @${ok.handle}. Nothing was posted.`);
});
$('connect-instagram').addEventListener('submit', async (event) => {
  event.preventDefault();
  const f = event.target;
  const button = f.querySelector('button[type=submit]');
  button.disabled = true;
  button.textContent = 'Testing…';
  $('instagram-status').textContent = '';
  const ok = await accountCall('POST', `/api/accounts/${f.channel.value || 'instagram'}`, { token: f.token.value }, 'instagram-status');
  f.token.value = '';
  button.disabled = false;
  button.textContent = 'Test and connect';
  if (ok) notify(`Saved. Connected as @${ok.handle}. Nothing was posted.`);
});
async function loadPhotoLink() {
  const res = await fetch('/api/photo-link').catch(() => null);
  if (!res?.ok) return;
  const p = await res.json();
  $('connect-photos').hidden = p.connected;
  const card = $('photos-card');
  card.hidden = !p.connected;
  if (!p.connected) return;
  const test = el('button', { type: 'button', textContent: 'Test again' });
  test.addEventListener('click', async () => { test.disabled = true; if (await photoCall('POST', '/api/photo-link/check')) notify('The photo link still works. Nothing was posted.'); test.disabled = false; });
  const off = el('button', { type: 'button', textContent: 'Disconnect' });
  off.addEventListener('click', async () => { if (await photoCall('DELETE', '/api/photo-link')) notify('Photo link disconnected. Instagram posts will wait.'); });
  card.replaceChildren(
    el('p', { className: 'acct-head' }, el('span', { className: 'dot instagram' }), el('strong', { textContent: 'Instagram photo link' }), el('span', { className: 'pill on', textContent: 'Connected' })),
    el('p', { className: 'connected-as', textContent: `Cloudflare R2 bucket ${p.bucket}` }),
    el('p', { className: 'hint', textContent: p.checkedAt ? `Checked ${new Date(p.checkedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}` : '' }),
    el('div', { className: 'actions' }, test, off));
}
async function photoCall(method, url, body = null) {
  const r = await accountCall(method, url, body, 'photos-status');
  await loadPhotoLink();
  return r;
}
$('connect-photos').addEventListener('submit', async (event) => {
  event.preventDefault();
  const f = event.target;
  const button = f.querySelector('button[type=submit]');
  button.disabled = true;
  button.textContent = 'Testing…';
  $('photos-status').textContent = '';
  const ok = await photoCall('POST', '/api/photo-link', { accountId: f.accountId.value, bucket: f.bucket.value, accessKeyId: f.accessKeyId.value, secretAccessKey: f.secretAccessKey.value });
  f.secretAccessKey.value = '';
  button.disabled = false;
  button.textContent = 'Test and connect';
  if (ok) notify('Saved. The photo link works. Nothing was posted.');
});
loadPhotoLink();
