const $ = (id) => document.getElementById(id);
const NAMES = {
  instagram: 'Instagram', threads: 'Threads', bluesky: 'Bluesky',
  tiktok: 'TikTok', substack: 'Substack', github: 'GitHub',
};
const STATUS = { draft: 'Draft', approved: 'Approved', posted: 'Posted', skipped: 'Skipped' };
let board = null;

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
  $('cuts').replaceChildren(...board.cuts.map((cut) => el('li', { className: `cut ${cut.status}` },
    el('strong', { textContent: NAMES[cut.platform] ?? cut.platform }),
    el('span', { className: 'status', textContent: STATUS[cut.status] ?? cut.status }),
    el('p', { className: 'format', textContent: cut.format }),
  )));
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
