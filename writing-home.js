// Reads from Writing Home on the Mini. Never writes there.
import { InputError } from './errors.js';
import { boardFor } from './weeks.js';
import { editCut } from './cuts.js';

const isMargot = (d) => d.project === 'margot-drafts' || /^margot drafts$/i.test(d.projectTitle ?? '');

export function writingHomeClient(base) {
  async function get(p) {
    let res;
    try {
      res = await fetch(base + p, { signal: AbortSignal.timeout(8000) });
    } catch {
      throw new InputError(503, 'Writing Home not reachable');
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new InputError(503, 'Writing Home not reachable');
    return res.json();
  }
  async function drafts() {
    return (await get('/api/drafts'))?.drafts ?? [];
  }
  // One piece: its title (from the drafts list) and full text.
  async function piece(project, card) {
    if (typeof project !== 'string' || typeof card !== 'string' || !project || !card) {
      throw new InputError(400, 'project and card are required');
    }
    const meta = (await drafts()).find((d) => d.project === project && d.card === card);
    const body = meta && await get(`/api/projects/${encodeURIComponent(project)}/text/${encodeURIComponent(card)}`);
    if (!meta || !body) throw new InputError(404, "That piece isn't in Writing Home");
    return { ...meta, text: body.text ?? '' };
  }
  return { drafts, piece };
}

export function setAnchor(data, weekOf, piece) {
  const week = data.weeks.find((w) => w.weekOf === weekOf);
  if (!week) throw new InputError(404, 'No such week');
  week.anchorTitle = piece.title;
  week.anchorWritingHomeId = `${piece.project}/${piece.card}`;
  // Substack gets the whole piece, but only into an empty draft, never over your edits.
  const substack = data.cuts.find((c) => c.weekOf === weekOf && c.platform === 'substack');
  if (substack && substack.status === 'draft' && !substack.text.trim()) {
    substack.text = piece.text;
    substack.writingHomeRef = week.anchorWritingHomeId;
  }
  return boardFor(data, weekOf);
}

export function importIntoCut(data, id, piece) {
  const cut = editCut(data, id, { text: piece.text });
  cut.draftedBy = isMargot(piece) ? 'margot' : 'bianca';
  cut.writingHomeRef = `${piece.project}/${piece.card}`;
  return cut;
}
