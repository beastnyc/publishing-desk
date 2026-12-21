// Brands live in PR Desk (one list for both apps). Publishing Desk reads them over loopback,
// keeps only id, name and kind, and remembers the last good list for when PR Desk is down.
export const PR_DESK_BRANDS_URL = 'http://127.0.0.1:5195/api/brands';
const KINDS = new Set(['personal', 'project']);

export async function loadBrands(data, fetchImpl = fetch, url = PR_DESK_BRANDS_URL) {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) throw new Error(`PR Desk answered ${res.status}`);
    const list = await res.json();
    if (!Array.isArray(list)) throw new Error('PR Desk sent no list');
    const brands = list
      .filter((b) => b && typeof b.id === 'string' && typeof b.name === 'string')
      .map((b) => ({ id: b.id, name: b.name, kind: KINDS.has(b.kind) ? b.kind : 'project' }));
    data.brands = brands;
    return { brands, live: true };
  } catch {
    return { brands: Array.isArray(data.brands) ? data.brands : [], live: false };
  }
}
