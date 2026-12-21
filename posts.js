import { randomUUID } from 'node:crypto';
import { InputError } from './errors.js';
import { destinationsOf } from './destinations.js';
import { approveCut, scheduleCut } from './cuts.js';
import { nextFreeSlot } from './posting-times.js';

const ACTIONS = new Set(['draft', 'approve', 'queue']);

// The New post window: one text, several channels, one new post per channel.
// "approve" and "queue" are Bianca's yes on exactly this text, pressed by her in the window.
// All or nothing: a throw here means the caller's mutate() saves nothing.
export function createPosts(data, { weekOf, text, channels, action, ideaId = null, draftedBy = 'bianca' } = {}, now) {
  if (!ACTIONS.has(action)) throw new InputError(400, 'action must be draft, approve or queue');
  if (!Array.isArray(channels) || channels.length === 0) throw new InputError(400, 'Pick at least one channel');
  if (typeof text !== 'string') throw new InputError(400, 'text must be a string');
  if (!data.weeks.some((w) => w.weekOf === weekOf)) throw new InputError(404, 'Plan this week first');
  const idea = ideaId === null ? null : (data.ideas ?? []).find((i) => i.id === ideaId);
  if (ideaId !== null && !idea) throw new InputError(404, 'No such idea');
  const dests = [...new Set(channels)].map((id) => {
    const d = destinationsOf(data).find((x) => x.id === id && x.active);
    if (!d) throw new InputError(404, `No such channel: ${id}`);
    return d;
  });
  const made = dests.map((d) => {
    const cut = {
      id: randomUUID(), weekOf, platform: d.id, format: d.format, text,
      draftedBy: draftedBy === 'margot' ? 'margot' : 'bianca', status: 'draft', composed: true, ideaId,
      approvedFingerprint: null, approvedAt: null, postedUrl: null, postedAt: null,
    };
    data.cuts.push(cut);
    return cut;
  });
  if (idea) {
    if (action === 'draft') { if (idea.status !== 'used') idea.status = 'drafting'; } else Object.assign(idea, { status: 'used', usedInWeek: weekOf });
  }
  if (action === 'draft') return made;
  for (const cut of made) approveCut(data, cut.id, now);
  if (action === 'queue') {
    for (const cut of made) {
      const name = dests.find((d) => d.id === cut.platform).name;
      let at;
      try { at = nextFreeSlot(data, cut.platform, now); } catch (err) {
        throw new InputError(err.status ?? 409, `${name}: ${err.message}`);
      }
      scheduleCut(data, cut.id, { at }, now);
    }
  }
  return made;
}
