import { createHash } from 'node:crypto';
import { InputError } from './weeks.js';

export const fingerprint = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

function find(data, id) {
  const cut = data.cuts.find((c) => c.id === id);
  if (!cut) throw new InputError(404, 'No such cut');
  return cut;
}

export function editCut(data, id, { text } = {}) {
  const cut = find(data, id);
  if (typeof text !== 'string') throw new InputError(400, 'text must be a string');
  if (cut.status === 'posted') throw new InputError(409, 'This cut is already posted and can no longer be edited');
  if (text === cut.text && cut.status !== 'skipped') return cut;
  cut.text = text;
  cut.status = 'draft';
  cut.approvedFingerprint = null;
  cut.approvedAt = null;
  return cut;
}

export function approveCut(data, id, now) {
  const cut = find(data, id);
  if (cut.status === 'posted') throw new InputError(409, 'This cut is already posted');
  if (!cut.text.trim()) throw new InputError(409, 'Write the text before approving it');
  cut.status = 'approved';
  cut.approvedFingerprint = fingerprint(cut.text);
  cut.approvedAt = now.toISOString();
  return cut;
}

export function markPosted(data, id, { url } = {}, now) {
  const cut = find(data, id);
  let parsed;
  try { parsed = new URL(url); } catch { /* handled below */ }
  if (!parsed || parsed.protocol !== 'https:') throw new InputError(400, 'The posted link must be an https:// URL');
  if (cut.status !== 'approved' || cut.approvedFingerprint !== fingerprint(cut.text)) {
    throw new InputError(409, 'Approve this exact text before marking it posted');
  }
  cut.status = 'posted';
  cut.postedUrl = parsed.href;
  cut.postedAt = now.toISOString();
  return cut;
}

export function skipCut(data, id) {
  const cut = find(data, id);
  if (cut.status === 'posted') throw new InputError(409, 'This cut is already posted');
  cut.status = 'skipped';
  cut.approvedFingerprint = null;
  cut.approvedAt = null;
  return cut;
}
