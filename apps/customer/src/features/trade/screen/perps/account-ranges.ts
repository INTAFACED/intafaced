import type { VenueHistoryRange } from '../../venue-api';

export const ACCOUNT_RANGES = ['1D', '1W', '1M', '3M', 'YTD', '1Y', 'ALL'] as const;
export type AccountRange = (typeof ACCOUNT_RANGES)[number];

export const READ_OF: Record<AccountRange, VenueHistoryRange> = {
  '1D': 'day',
  '1W': 'week',
  '1M': 'month',
  '3M': 'all',
  YTD: 'all',
  '1Y': 'all',
  ALL: 'all',
};

const LEAST_POINTS = 20;

function startOf(range: AccountRange, now: Date): number | null {
  const [y, m, d] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()];
  if (range === '3M') return Date.UTC(y, m - 3, Math.min(d, new Date(Date.UTC(y, m - 2, 0)).getUTCDate()));
  if (range === 'YTD') return Date.UTC(y, 0, 1);
  if (range === '1Y') return Date.UTC(y - 1, m, Math.min(d, new Date(Date.UTC(y - 1, m + 1, 0)).getUTCDate()));
  return null;
}

export function cutRange<T extends { at: string }>(history: readonly T[], range: AccountRange, now: Date): readonly T[] | null {
  const from = startOf(range, now);
  if (from === null) return history;
  const first = history[0];
  if (!first || Date.parse(first.at) > from) return null;
  const part = history.filter((p) => Date.parse(p.at) >= from);
  return part.length >= LEAST_POINTS ? part : null;
}
