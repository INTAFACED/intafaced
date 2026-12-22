import {
  filterRows,
  sortRowsBy,
  sortsOf,
  type Column,
  type ColumnFilterKind,
  type SortableColumn,
  type SortState,
  type SortType,
  type TableView,
  type TableViewControl,
  type TableViewWords,
} from '@intafaced/ui/lit/templates';
import { createContext, useContext, useMemo, useState } from 'react';
import { tableViewCopy } from './table-view-copy';

export interface TableViews {
  of(table: string): TableView | null;
  keep(table: string, view: TableView): void;
}

const TableViewsContext = createContext<TableViews | null>(null);
export const TableViewsProvider = TableViewsContext.Provider;

const TableKeyAtContext = createContext<HTMLElement | null | undefined>(undefined);
export const TableKeyAtProvider = TableKeyAtContext.Provider;

export type DeskColumnKeys<Row> = Readonly<
  Record<string, { type: SortType; value: (row: Row) => string | null; filter?: ColumnFilterKind | false }>
>;

export function sortableOf<Row>(keys: DeskColumnKeys<Row>): SortableColumn<Row>[] {
  return Object.entries(keys).map(([id, k]) => ({ id, sortType: k.type, value: k.value }));
}

export function useTableViewWords(): TableViewWords {
  const { t } = tableViewCopy.useCopy();
  return useMemo(
    () => ({
      key: t('Customise view'),
      open: (table) => t('Arrange', { table }),
      columns: t('Columns'),
      earlier: (column) => t('Earlier', { column }),
      later: (column) => t('Later', { column }),
      wider: (column) => t('Wider', { column }),
      narrower: (column) => t('Narrower', { column }),
      resetWidths: t('Reset widths'),
      sort: t('Sort'),
      sortSaid: (column, direction, type) =>
        type === 'decimal'
          ? t(direction === 'desc' ? 'High first' : 'Low first', { column })
          : t(direction === 'asc' ? 'A to Z' : 'Z to A', { column }),
      reverseSort: (column) => t('Reverse', { column }),
      removeSort: (column) => t('Stop sorting', { column }),
      thenBy: t('Then by'),
      noSort: t('No sort'),
      filter: t('Filter'),
      contains: (column) => t('Contains', { column }),
      from: (column) => t('From', { column }),
      to: (column) => t('To', { column }),
      filterSaid: (column, f) => {
        if ('has' in f) return t('Filter text', { column, text: f.has.trim() });
        if ('in' in f) return t('Filter one of', { column, values: f.in.join(', ') });
        if (f.min && f.max) return t('Filter range', { column, min: f.min, max: f.max });
        return f.min ? t('Filter from', { column, min: f.min }) : t('Filter to', { column, max: f.max ?? '' });
      },
      removeFilter: (filter) => t('Remove filter', { filter }),
      shown: (count, total) => t('Shown', { count: String(count), total: String(total) }),
      clearFilters: t('Clear filters'),
      noMatch: t('No match'),
    }),
    [t],
  );
}

function columnsOf(view: TableView | null): TableView {
  const { order, hide, w } = view ?? {};
  return { ...(order ? { order } : {}), ...(hide ? { hide } : {}), ...(w ? { w } : {}) };
}

export function useDeskTable<Row>(
  table: string,
  rows: readonly Row[],
  keys: DeskColumnKeys<Row>,
  on: boolean,
  opening: SortState | null = null,
  fixed: readonly string[] = ['market'],
  columnsLike: string | null = null,
) {
  const views = useContext(TableViewsContext);
  const keyAt = useContext(TableKeyAtContext);
  const words = useTableViewWords();
  const [own, setOwn] = useState<{ table: string; view: TableView } | null>(null);
  const arranged = views ? views.of(table) : own?.table === table ? own.view : null;
  const view: TableView = arranged ?? columnsOf(columnsLike === null ? null : (views?.of(columnsLike) ?? null));
  const sortable = sortableOf(keys);
  const sorts = sortsOf(view, opening ? [opening] : []);
  const shown = on ? sortRowsBy(filterRows(rows, sortable, view.filter ?? {}), sortable, sorts) : rows;
  const filters: Record<string, ColumnFilterKind> = {};
  for (const [id, k] of Object.entries(keys)) if (k.filter !== false) filters[id] = k.filter ?? (k.type === 'decimal' ? 'range' : 'text');
  const columns = (cols: readonly Column<Row>[]): Column<Row>[] =>
    on
      ? cols.map((c) => ({
          ...c,
          ...(keys[c.key] ? { sortType: keys[c.key]!.type } : {}),
          ...(fixed.includes(c.key) ? { fixed: 'start' as const } : c.label === '' ? { fixed: 'end' as const } : {}),
        }))
      : [...cols];
  const control: TableViewControl = {
    value: view,
    sorts,
    filters,
    total: rows.length,
    words,
    ...(keyAt === undefined ? {} : { keyAt }),
    onChange: (next) => {
      setOwn({ table, view: next });
      views?.keep(table, next);
    },
  };
  return { rows: shown, columns, tableProps: on ? { view: control } : {}, sorts };
}
