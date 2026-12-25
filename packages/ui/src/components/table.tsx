'use client';

import * as React from 'react';
import { ArrowUpDown, ChevronDown, ChevronUp } from 'lucide-react';
import { cn, focusRing } from './cn.js';
import { DEFAULT_DENSITY, type Density } from './density.js';
import { ariaSortOf, nextSort, rowKeyAction, type SortState, type SortType } from './table-logic.js';

export interface TableColumn<Row> {
  id: string;
  header: React.ReactNode;
  headerLabel?: string;
  value?: (row: Row) => string | null;
  cell?: (row: Row, context: { index: number }) => React.ReactNode;
  numeric?: boolean;
  align?: 'start' | 'end' | 'center';
  sortable?: boolean;
  sortType?: SortType;
  sortValue?: (row: Row) => string | null;
  width?: number | string;
  pin?: 'start';
}

export interface TableProps<Row> {
  label: string;
  columns: readonly TableColumn<Row>[];
  rows: readonly Row[];
  getRowId: (row: Row) => string;
  density?: Density;
  emptyState?: React.ReactNode;
  sort?: SortState | null;
  onSortChange?: (sort: SortState) => void;
  onRowActivate?: (row: Row) => void;
  stickyHeader?: boolean;
  maxHeight?: number;
  minWidth?: number | string;
  className?: string;
}

const rowHeightClass: Record<Density, string> = {
  dense: 'h-(--if-table-row-h-dense)',
  comfortable: 'h-(--if-table-row-h)',
};
const headHeightClass: Record<Density, string> = {
  dense: 'h-(--if-table-head-h-dense)',
  comfortable: 'h-(--if-table-head-h)',
};
const cellPadding: Record<Density, string> = { dense: 'px-2', comfortable: 'px-3' };
const cellText: Record<Density, string> = { dense: 'text-sm', comfortable: 'text-base' };

function alignOf<Row>(column: TableColumn<Row>): 'start' | 'end' | 'center' {
  return column.align ?? (column.numeric ? 'end' : 'start');
}

const alignClass = { start: 'text-left', end: 'text-right', center: 'text-center' } as const;

function widthStyle(width: number | string | undefined): React.CSSProperties | undefined {
  return width === undefined ? undefined : { width };
}

function columnName<Row>(column: TableColumn<Row>): string | undefined {
  if (typeof column.header === 'string' && column.header !== '') return column.header;
  return column.headerLabel;
}

function sortTypeOf<Row>(column: TableColumn<Row>): SortType {
  return column.sortType ?? (column.numeric ? 'decimal' : 'text');
}

function SortGlyph({ state }: { state: 'ascending' | 'descending' | 'none' }) {
  const props = { size: 14, strokeWidth: 2, 'aria-hidden': true as const, className: 'shrink-0' };
  if (state === 'ascending') return <ChevronUp {...props} />;
  if (state === 'descending') return <ChevronDown {...props} />;
  return <ArrowUpDown {...props} className="shrink-0 text-fg-3" />;
}

interface BodyProps<Row> {
  columns: readonly TableColumn<Row>[];
  rows: readonly Row[];
  getRowId: (row: Row) => string;
  density: Density;
  interactive: boolean;
  focusIndex: number;
  onRowKeyDown: (event: React.KeyboardEvent<HTMLTableRowElement>, index: number, row: Row) => void;
  onRowClick: (event: React.MouseEvent<HTMLTableRowElement>, index: number, row: Row) => void;
}

function RowView<Row>({ row, index, body }: { row: Row; index: number; body: BodyProps<Row> }) {
  const { columns, density, interactive } = body;
  return (
    <tr
      data-slot="table-row"
      data-row-index={index}
      tabIndex={interactive ? (index === body.focusIndex ? 0 : -1) : undefined}
      onKeyDown={interactive ? (e) => body.onRowKeyDown(e, index, row) : undefined}
      onClick={interactive ? (e) => body.onRowClick(e, index, row) : undefined}
      className={cn(
        rowHeightClass[density],
        'group/row transition-colors duration-(--if-t-fast) ease-if hover:bg-hover',
        interactive &&
          'cursor-default outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-focus',
      )}
    >
      {columns.map((column, c) => {
        const align = alignOf(column);
        const content = column.cell ? column.cell(row, { index }) : (column.value?.(row) ?? null);
        return (
          <td
            key={column.id}
            data-align={align}
            data-label={columnName(column)}
            className={cn(
              cellPadding[density],
              cellText[density],
              alignClass[align],
              'overflow-hidden text-ellipsis whitespace-nowrap text-fg',
              column.numeric && 'if-num tabular-nums',
              column.pin === 'start' && c === 0 && 'sticky left-0 z-5 bg-bg group-hover/row:bg-hover',
            )}
          >
            {content === null ? <span className="text-fg-2">—</span> : content}
          </td>
        );
      })}
    </tr>
  );
}

function focusPendingRow(scroll: HTMLDivElement | null, pending: React.RefObject<number | null>) {
  const target = pending.current;
  if (target === null) return;
  const el = scroll?.querySelector<HTMLElement>(`tr[data-row-index="${target}"]`);
  if (el) {
    pending.current = null;
    el.focus();
  }
}

function scrollStyle(maxHeight: number | undefined, sideways: boolean): React.CSSProperties | undefined {
  if (!maxHeight && !sideways) return undefined;
  return { ...(sideways ? { containerType: 'inline-size' as const } : {}), ...(maxHeight ? { maxHeight } : {}) };
}

function StatePin({ pinned, children }: { pinned: boolean; children: React.ReactNode }) {
  if (!pinned) return <>{children}</>;
  return (
    <div data-slot="table-state-pin" className="sticky start-0 w-[100cqi]">
      {children}
    </div>
  );
}

const nothingToShow = (
  <div className="flex flex-col items-center justify-center gap-1 px-4 py-8 text-center">
    <h3 className="text-md font-medium text-fg">Nothing to show</h3>
  </div>
);

export function Table<Row>({
  label,
  columns,
  rows,
  getRowId,
  density = DEFAULT_DENSITY,
  emptyState,
  sort = null,
  onSortChange,
  onRowActivate,
  stickyHeader = true,
  maxHeight,
  minWidth,
  className,
}: TableProps<Row>) {
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const pendingFocus = React.useRef<number | null>(null);
  const [focusIndex, setFocusIndex] = React.useState(0);
  const interactive = onRowActivate !== undefined;
  const scrollable = maxHeight !== undefined || minWidth !== undefined;
  const scrollerFocusable = scrollable && (!interactive || rows.length === 0);

  React.useLayoutEffect(() => {
    focusPendingRow(scrollRef.current, pendingFocus);
  });

  const focusRow = (index: number) => {
    pendingFocus.current = index;
    setFocusIndex(index);
  };

  const body: BodyProps<Row> = {
    columns,
    rows,
    getRowId,
    density,
    interactive,
    focusIndex: Math.min(focusIndex, Math.max(0, rows.length - 1)),
    onRowKeyDown: (event, index, row) => {
      if (event.target !== event.currentTarget) return;
      const action = rowKeyAction(event.key, index, rows.length);
      if (action === null) return;
      event.preventDefault();
      if (action === 'activate') onRowActivate?.(row);
      else if (action !== 'stay') focusRow(action);
    },
    onRowClick: (event, index, row) => {
      const target = event.target as HTMLElement;
      if (target.closest('a, button, input, [role="checkbox"], [role="button"]')) return;
      setFocusIndex(index);
      onRowActivate?.(row);
    },
  };

  return (
    <div data-slot="table" data-density={density} className={cn('relative w-full', className)}>
      <div
        ref={scrollRef}
        data-slot="table-scroll"
        role={scrollable ? 'region' : undefined}
        aria-label={scrollable ? label : undefined}
        tabIndex={scrollerFocusable ? 0 : undefined}
        style={scrollStyle(maxHeight, minWidth !== undefined)}
        className={cn('w-full overflow-x-auto', maxHeight && 'overflow-y-auto', scrollerFocusable && focusRing)}
      >
        <table
          role={interactive ? 'grid' : undefined}
          style={minWidth === undefined ? undefined : { minWidth }}
          className="w-full table-fixed border-separate border-spacing-0 text-fg"
        >
          <caption className="sr-only">{label}</caption>
          <colgroup>
            {columns.map((column) => (
              <col key={column.id} style={widthStyle(column.width)} />
            ))}
          </colgroup>
          <thead>
            <tr className={headHeightClass[density]}>
              {columns.map((column, c) => {
                const align = alignOf(column);
                const sortState = ariaSortOf(sort, column.id);
                const sortable = column.sortable === true && onSortChange !== undefined;
                return (
                  <th
                    key={column.id}
                    scope="col"
                    data-align={align}
                    aria-sort={column.sortable ? sortState : undefined}
                    className={cn(
                      'border-b border-line bg-bg text-xs font-normal text-fg-2',
                      cellPadding[density],
                      alignClass[align],
                      'overflow-hidden text-ellipsis whitespace-nowrap',
                      stickyHeader && 'sticky top-0 z-10',
                      column.pin === 'start' && c === 0 && cn('left-0 z-20', !stickyHeader && 'sticky'),
                    )}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        data-slot="table-sort"
                        aria-label={column.headerLabel}
                        onClick={() => onSortChange(nextSort(sort, column.id, sortTypeOf(column)))}
                        className={cn(
                          'inline-flex max-w-full items-center gap-1 rounded-xs text-xs font-normal transition-colors duration-(--if-t-fast) ease-if hover:text-fg',
                          align === 'end' && 'flex-row-reverse',
                          sortState !== 'none' && 'text-fg',
                          focusRing,
                        )}
                      >
                        <span className="overflow-hidden text-ellipsis">{column.header}</span>
                        <SortGlyph state={sortState} />
                      </button>
                    ) : column.headerLabel && !column.header ? (
                      <span className="sr-only">{column.headerLabel}</span>
                    ) : (
                      column.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr data-slot="table-empty-row">
                <td colSpan={columns.length} className="p-0">
                  <StatePin pinned={minWidth !== undefined}>{emptyState ?? nothingToShow}</StatePin>
                </td>
              </tr>
            ) : (
              rows.map((row, index) => <RowView key={getRowId(row)} row={row} index={index} body={body} />)
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
