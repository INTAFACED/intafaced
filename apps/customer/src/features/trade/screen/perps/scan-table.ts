import { SCREEN_COLUMNS, SCREEN_SORTS } from '@intafaced/contracts/watchlists-preferences';
import { decodeSort, type SortState } from '@intafaced/ui/lit/templates';
import type { ScreenColumn, ScreenFilters, ScreenSort, ScreenStart } from '../../screener/model';

export type Movers = 'gainers' | 'losers';

export const moversOf = (start: ScreenStart | null): Movers | null => (start === 'gainers' || start === 'losers' ? start : null);

export function withMovers(filters: ScreenFilters, movers: Movers | null): ScreenFilters {
  if (movers === 'gainers') return { ...filters, changeMin: filters.changeMin ?? '0' };
  return movers === 'losers' ? { ...filters, changeMax: filters.changeMax ?? '0' } : filters;
}

export interface ScanTable {
  sorts: SortState[];
  order: string[] | undefined;
  w: Record<string, number> | undefined;
}

export const KEY_OF_COLUMN: Record<ScreenColumn, string> = {
  last: 'price',
  change: 'change',
  volume: 'volume',
  high: 'high',
  low: 'low',
  funding: 'funding',
  openInterest: 'openInterest',
};

const KEY_OF_SORT: Record<ScreenSort['by'], string> = { ...KEY_OF_COLUMN, symbol: 'market' };

export const sortOfScreen = (sort: ScreenSort): SortState => ({ columnId: KEY_OF_SORT[sort.by], direction: sort.direction });

export function screenSortOf(sorts: readonly SortState[]): ScreenSort | null {
  const first = sorts[0];
  const by = first ? SCREEN_SORTS.find((one) => KEY_OF_SORT[one] === first.columnId) : undefined;
  return first && by ? { by, direction: first.direction } : null;
}

export function sortsOfKept(kept: { sorts?: readonly string[] | undefined; sort: ScreenSort | null } | null): SortState[] {
  if (kept?.sorts) return kept.sorts.flatMap((text) => decodeSort(text) ?? []).slice(0, 3);
  return kept?.sort ? [sortOfScreen(kept.sort)] : [];
}

export function shownInOrder(
  offered: readonly ScreenColumn[],
  picked: readonly ScreenColumn[],
  order: readonly string[] | undefined,
): ScreenColumn[] {
  const rank = (column: ScreenColumn) => {
    const at = order?.indexOf(KEY_OF_COLUMN[column]) ?? -1;
    return at < 0 ? SCREEN_COLUMNS.length + SCREEN_COLUMNS.indexOf(column) : at;
  };
  return offered.filter((column) => picked.includes(column)).sort((a, b) => rank(a) - rank(b));
}

export const scanOrder = (columns: readonly ScreenColumn[]): string[] => [
  ...columns.map((column) => KEY_OF_COLUMN[column]),
  ...SCREEN_COLUMNS.filter((column) => !columns.includes(column)).map((column) => KEY_OF_COLUMN[column]),
];
