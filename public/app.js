const $ = (id) => document.getElementById(id);
const NAMES = {
  instagram: 'Instagram', threads: 'Threads', bluesky: 'Bluesky',
  tiktok: 'TikTok', substack: 'Substack', github: 'GitHub',
};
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
}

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
  text.setAttribute('aria-label', `${NAMES[cut.platform]} text`);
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
      el('strong', { textContent: NAMES[cut.platform] ?? cut.platform }),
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
