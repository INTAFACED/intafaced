export const SEARCH_MISS_DAYS = 14;

interface SearchMissDay {
  readonly day: string;
  readonly count: number;
}

export interface SearchMisses {
  readonly from: string;
  readonly to: string;
  readonly days: readonly SearchMissDay[];
  readonly total: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function readSearchMisses(raw: unknown): SearchMisses | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.kind !== 'search_miss' || r.approximate !== true) return null;
  if (typeof r.from !== 'string' || typeof r.to !== 'string' || !Array.isArray(r.days)) return null;
  const days: SearchMissDay[] = [];
  for (const d of r.days) {
    if (!d || typeof d !== 'object') return null;
    const { day, count } = d as Record<string, unknown>;
    if (typeof day !== 'string' || !DAY.test(day) || typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null;
    days.push({ day, count });
  }
  return { from: r.from, to: r.to, days, total: days.reduce((sum, d) => sum + d.count, 0) };
}
