// Insights from the Desk's own records: what got published, what's waiting, how weeks went.
// No platform stats (likes, reach): those need accounts, which are out of scope for now.
export function insightsFor(data, now = new Date(), only = null) {
  const cuts = (data.cuts ?? []).filter((c) => !only || only.has(c.platform));
  const best = new Set((data.checks ?? []).map((c) => c.bestCutId).filter(Boolean));
  const posted = cuts.filter((c) => c.status === 'posted');
  const live = cuts.filter((c) => c.status !== 'skipped');
  const totals = {
    published: posted.length,
    byDesk: posted.filter((c) => c.publishedBy === 'desk').length,
    scheduled: live.filter((c) => c.status === 'approved' && c.scheduledAt && new Date(c.scheduledAt) > now && !c.publishError).length,
    waiting: live.filter((c) => c.status === 'draft').length,
    failed: live.filter((c) => c.status === 'approved' && c.publishError).length,
    margotDrafts: cuts.filter((c) => c.draftedBy === 'margot').length,
    ideasUsed: (data.ideas ?? []).filter((i) => i.status === 'used').length,
    anchorsShipped: (data.weeks ?? []).filter((w) => w.anchorShipped).length,
  };
  const weeks = [...(data.weeks ?? [])].sort((a, b) => b.weekOf.localeCompare(a.weekOf)).slice(0, 12).map((w) => {
    const mine = live.filter((c) => c.weekOf === w.weekOf);
    const bestCut = cuts.find((c) => c.weekOf === w.weekOf && best.has(c.id));
    return {
      weekOf: w.weekOf, planned: mine.length,
      approved: mine.filter((c) => c.status === 'approved' || c.status === 'posted').length,
      published: mine.filter((c) => c.status === 'posted').length,
      anchorShipped: Boolean(w.anchorShipped), best: bestCut?.platform ?? null,
    };
  });
  const byChannel = new Map();
  for (const c of posted) {
    const row = byChannel.get(c.platform) ?? { channel: c.platform, published: 0, best: 0 };
    row.published += 1;
    if (best.has(c.id)) row.best += 1;
    byChannel.set(c.platform, row);
  }
  const channels = [...byChannel.values()].sort((a, b) => b.published - a.published || a.channel.localeCompare(b.channel));
  return { totals, weeks, channels };
}
