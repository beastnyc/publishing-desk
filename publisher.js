// Publishes approved, scheduled posts at their time. Your yes is checked again right before posting:
// if the text no longer matches what you approved, nothing is sent.
import { fingerprint } from './cuts.js';
import { InputError } from './errors.js';
import { tid } from './publishers/bluesky.js';

const LATE_LIMIT_MS = 6 * 60 * 60 * 1000;
const STUCK_MS = 10 * 60 * 1000;

export function createPublisher({ mutate, now, adapters = {}, loadMedia = async () => [] }) {
  const busy = new Set();

  // Step 1, inside the write queue: check the gate and claim the post.
  const claim = (id, { force }) => mutate((data) => {
    const cut = data.cuts.find((c) => c.id === id);
    if (!cut) throw new InputError(404, 'No such cut');
    if (cut.status !== 'approved') throw new InputError(409, 'Approve this exact text before publishing it');
    if (cut.approvedFingerprint !== fingerprint(cut.text)) {
      cut.publishError = 'The text changed after you approved it, so it was not posted. Approve it again.';
      cut.scheduledAt = null;
      return { skip: true, cut: structuredClone(cut) };
    }
    if (!adapters[cut.platform]) {
      const msg = `${cut.platform} isn't connected yet, so post it yourself and paste the link.`;
      if (cut.publishError !== msg) cut.publishError = msg;
      return { skip: true, cut: structuredClone(cut) };
    }
    if (!force && cut.scheduledAt && now() - new Date(cut.scheduledAt) > LATE_LIMIT_MS) {
      cut.publishError = 'It missed its time by more than 6 hours (was the Mini asleep?), so it waited for you. Pick a new time or press Publish now.';
      cut.scheduledAt = null;
      return { skip: true, cut: structuredClone(cut) };
    }
    cut.publishKey ||= tid(now());
    cut.publishingAt = now().toISOString();
    return { skip: false, cut: structuredClone(cut) };
  });

  async function publishOne(id, { force = false } = {}) {
    if (busy.has(id)) throw new InputError(409, 'Already publishing');
    busy.add(id);
    try {
      const { skip, cut } = await claim(id, { force });
      if (skip) return { outcome: 'skipped', cut };
      try {
        const result = await adapters[cut.platform].publish({ text: cut.text, key: cut.publishKey, media: await loadMedia(cut) });
        if (result.draft) {
          // In the platform's drafts, not live: it stays Approved until you finish it there and paste the link.
          const sent = await mutate((data) => {
            const c = data.cuts.find((x) => x.id === id);
            Object.assign(c, { sentToDraftsAt: now().toISOString(), scheduledAt: null, publishingAt: null, publishError: null });
            return structuredClone(c);
          });
          return { outcome: 'drafted', cut: sent };
        }
        const { url } = result;
        const done = await mutate((data) => {
          const c = data.cuts.find((x) => x.id === id);
          Object.assign(c, { status: 'posted', postedUrl: url, postedAt: now().toISOString(), publishedBy: 'desk', publishingAt: null, publishError: null });
          return structuredClone(c);
        });
        return { outcome: 'published', cut: done };
      } catch (err) {
        const failed = await mutate((data) => {
          const c = data.cuts.find((x) => x.id === id);
          Object.assign(c, { publishingAt: null, scheduledAt: null, publishError: `Not posted: ${err.message}` });
          return structuredClone(c);
        });
        return { outcome: 'failed', cut: failed };
      }
    } finally {
      busy.delete(id);
    }
  }

  async function publishDue() {
    const t = now();
    const data = await mutate((d) => d.cuts.filter((c) => c.status === 'approved' && c.scheduledAt && new Date(c.scheduledAt) <= t
      && (!c.publishingAt || t - new Date(c.publishingAt) > STUCK_MS)).map((c) => c.id));
    const report = { published: [], drafted: [], failed: [], skipped: [] };
    for (const id of data) {
      const { outcome } = await publishOne(id);
      report[outcome].push(id);
    }
    return report;
  }

  return { publishOne, publishDue, channels: () => Object.keys(adapters) };
}
