import { randomUUID } from 'node:crypto';
import { InputError } from './errors.js';

// Starter shapes for a post. Structure only, with [blanks]: the words are always Bianca's.
const STARTERS = [
  ['lesson', 'One lesson', 'Field notes', 'One thing [project] taught me this week:\n\n[the lesson]\n\nWhy it matters: [why]'],
  ['three-things', 'Three things', 'Field notes', 'Three things I learned from [topic]:\n\n1. [first]\n2. [second]\n3. [third]'],
  ['behind-scenes', 'Behind the scenes', 'Building in the open', 'Behind the scenes of [project]: [what you are doing right now]\n\n[one honest detail]'],
  ['progress', 'Progress update', 'Building in the open', '[project], week [number]:\n\nDone: [done]\nStuck on: [stuck]\nNext: [next]'],
  ['changed-mind', 'I changed my mind', 'The generalist problem', 'I used to think [old view].\n\nNow I think [new view], because [what changed].'],
  ['question', 'Ask your people', 'Community', 'Question for you: [question]\n\nMy answer: [your answer]'],
  ['tool', 'A tool I use', 'Taking back the web', 'A tool I keep coming back to: [tool]\n\nWhat it does for me: [use]\nWho it is for: [who]'],
  ['story', 'Small story', 'Making stories', '[a moment, in one line]\n\n[what happened next]\n\n[what it meant]'],
  ['new-piece', 'New piece is out', 'Announcements', 'New [essay / video / letter]: [title]\n\n[one line on why you wrote it]\n\n[link]'],
  ['launch', 'Launch', 'Announcements', '[name] is live.\n\nIt is for [who] who [need].\n\n[link]'],
].map(([id, name, category, body]) => ({ id: `builtin-${id}`, name, category, body, builtin: true }));

const own = (data) => (data.templates ??= []);

export const listTemplates = (data) => [...STARTERS, ...own(data)];

export function addTemplate(data, { name, category = 'Mine', body } = {}) {
  const n = typeof name === 'string' ? name.trim() : '';
  const b = typeof body === 'string' ? body.trim() : '';
  if (!n || n.length > 80) throw new InputError(400, 'A template needs a name (up to 80 characters)');
  if (!b || b.length > 4000) throw new InputError(400, 'A template needs some text (up to 4000 characters)');
  const t = { id: randomUUID(), name: n, category: String(category).trim().slice(0, 40) || 'Mine', body: b, builtin: false };
  own(data).push(t);
  return t;
}

export function deleteTemplate(data, id) {
  if (STARTERS.some((t) => t.id === id)) throw new InputError(409, 'Starter templates stay; save your own copy to change one');
  const list = own(data);
  const i = list.findIndex((t) => t.id === id);
  if (i < 0) throw new InputError(404, 'No such template');
  return list.splice(i, 1)[0];
}
