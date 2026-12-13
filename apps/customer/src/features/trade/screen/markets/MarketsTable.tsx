import { useMemo, type ReactNode } from 'react';
import { Table } from '@intafaced/ui/lit/templates';
import type { Decimal, MarketRow as MarketData } from '../../../../data';
import { useWhenSet } from '../../../../shared/outside';
import { marketsCopy } from './copy';
import { marketColumns, type FavoriteControl, type MarketLine } from './MarketRow';
import { ALL_COLUMNS, nextSort, type Entry, type MarketColumn, type Mode, type Sort, type SortKey } from './select';

const SORT_KEY: Partial<Record<MarketColumn, SortKey>> = { name: 'name', price: 'price', change: 'change', volume: 'volume' };

const VIRTUAL = { estimate: 60, after: 50 } as const;

export interface MarketsTableProps {
  entries: readonly Entry[];
  sparklines?: Record<string, Decimal[]>;
  mode: Mode;
  columns?: readonly MarketColumn[];
  sort?: Sort | null;
  onSortChange?: (sort: Sort | null) => void;
  favorite?: (market: MarketData) => FavoriteControl | undefined;
  hrefFor?: (market: MarketData, mode: Mode) => string;
  selectedSymbol?: string;
  loading?: boolean;
  skeletonRows?: number;
  onVisibleSymbolsChange?: (symbols: readonly string[]) => void;
  label: string;
  empty?: ReactNode;
}

export function MarketsTable({
  entries,
  sparklines,
  mode,
  columns = ALL_COLUMNS,
  sort = null,
  onSortChange,
  favorite,
  hrefFor,
  selectedSymbol,
  loading = false,
  skeletonRows = 8,
  onVisibleSymbolsChange,
  label,
  empty,
}: MarketsTableProps) {
  const { t } = marketsCopy.useCopy();
  const shown = useMemo(() => ALL_COLUMNS.filter((column) => columns.includes(column)), [columns]);
  const cols = useMemo(
    () => marketColumns(shown, { mode, hrefFor, favorite, sparklines }, t, (column) => Boolean(onSortChange && SORT_KEY[column])),
    [shown, mode, hrefFor, favorite, sparklines, t, onSortChange],
  );
  const lines: MarketLine[] = useMemo(
    () => (loading ? Array.from({ length: skeletonRows }, (_, ghost) => ({ ghost })) : entries.map((entry) => ({ entry }))),
    [loading, skeletonRows, entries],
  );
  const drawn = useMemo(() => (loading ? [] : entries.map((entry) => entry.market.symbol)), [loading, entries]);
  useWhenSet(onVisibleSymbolsChange ? drawn.join(',') : null, () => onVisibleSymbolsChange?.(drawn));
  return (
    <Table
      caption={label}
      columns={cols}
      rows={lines}
      rowKey={(line) => ('ghost' in line ? `ghost-${line.ghost}` : line.entry.market.symbol)}
      mode={mode}
      selected={selectedSymbol}
      sort={onSortChange && sort ? { columnId: sort.key, direction: sort.dir } : onSortChange ? null : undefined}
      onSort={onSortChange ? (next) => onSortChange(nextSort(sort, next.columnId as SortKey)) : undefined}
      empty={!loading && empty ? <div data-testid="mkt-empty">{empty}</div> : undefined}
      rowMarks={(line) => ({ 'data-testid': 'mkt-row', 'data-symbol': 'ghost' in line ? undefined : line.entry.market.symbol })}
      headMarks={{ 'data-testid': 'mkt-header' }}
      busy={loading}
      virtual={VIRTUAL}
    />
  );
}
