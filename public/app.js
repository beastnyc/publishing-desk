const $ = (id) => document.getElementById(id);
const nameOf = (id) => board?.destinations?.find((d) => d.id === id)?.name ?? id;
const STATUS = { draft: 'Draft', approved: 'Approved', posted: 'Posted', skipped: 'Skipped' };
let board = null;
const openCuts = new Set();

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

async function load(week = location.hash.slice(1) || 'current') {
  showError('');
  const res = await fetch(`/api/weeks/${encodeURIComponent(week)}`);
  const body = await res.json();
  if (!res.ok) return showError(body.error);
  board = body;
  render();
}

function render() {
  const date = new Date(`${board.weekOf}T12:00:00Z`);
  $('week-label').textContent = 'Week of ' + date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  $('new-week').hidden = Boolean(board.week);
  $('anchor').replaceChildren();
  if (board.week) {
    $('anchor').append(
      el('p', { className: 'pillar', textContent: board.week.pillar }),
      el('h2', { textContent: board.week.anchorTitle || 'Anchor piece not named yet' }),
    );
  }
  $('cuts').replaceChildren(...board.cuts.map(cutCard));
  renderAddSite();
  renderSites();
  $('check').hidden = !board.week;
  if (board.week && $('check').open) loadCheck();
}

let check = null;
async function loadCheck() {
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

$('check').addEventListener('toggle', () => { if ($('check').open) loadCheck(); });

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
  board.cuts = board.cuts.map((c) => (c.id === json.id ? json : c));
  render();
  return json;
}

function cutCard(cut) {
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

  const body = el('div', { className: 'cut-body' }, text, actions);
  if (cut.status === 'approved') {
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

  const card = el('details', { className: `cut ${cut.status}`, open: openCuts.has(cut.id) },
    el('summary', {},
      el('strong', { textContent: nameOf(cut.platform) }),
      el('span', { className: 'status', textContent: STATUS[cut.status] ?? cut.status }),
      el('span', { className: 'format', textContent: cut.format }),
    ),
    body,
  );
  card.addEventListener('toggle', () => (card.open ? openCuts.add(cut.id) : openCuts.delete(cut.id)));
  return el('li', {}, card);
}

$('prev').addEventListener('click', () => { location.hash = board.prev; });
$('next').addEventListener('click', () => { location.hash = board.next; });
window.addEventListener('hashchange', () => load());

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
  board = body;
  render();
});

load();

function renderAddSite() {
  const taken = new Set(board.cuts.map((c) => c.platform));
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
  board.cuts.push(json);
  openCuts.add(json.id);
  render();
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
});
