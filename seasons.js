// Events and seasons ("windows") live in PR Desk. Publishing Desk reads the ones Bianca
// accepted and adds its own draft-by date: posts get drafted two weeks before a window opens.
export const PR_DESK_SEASONS_URL = 'http://127.0.0.1:5195/api/seasons';
export const DRAFT_LEAD_DAYS = 14;

const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));
const minusDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const httpsOnly = (u) => { try { return new URL(u).protocol === 'https:' ? u : null; } catch { return null; } };

export async function loadSeasons({ from, to }, fetchImpl = fetch, base = PR_DESK_SEASONS_URL) {
  try {
    const res = await fetchImpl(`${base}?from=${from}&to=${to}`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) throw new Error(`PR Desk answered ${res.status}`);
    const list = await res.json();
    if (!Array.isArray(list)) throw new Error('PR Desk sent no list');
    const seasons = list
      .filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string' && isDay(s.start) && isDay(s.end))
      .map((s) => ({
        id: s.id, name: s.name, start: s.start, end: s.end, kind: typeof s.kind === 'string' ? s.kind : 'awareness',
        brandIds: Array.isArray(s.brandIds) ? s.brandIds.filter((b) => typeof b === 'string') : [],
        sourceUrl: httpsOnly(s.sourceUrl), prepBy: isDay(s.prepBy) ? s.prepBy : null,
        draftBy: minusDays(s.start, DRAFT_LEAD_DAYS),
      }))
      .sort((a, b) => a.start.localeCompare(b.start));
    return { seasons, live: true };
  } catch {
    return { seasons: [], live: false };
  }
}

export { isDay };
