import { stepFocus } from '../../components/step-focus.js';
import * as React from 'react';
import { ariaSortOf, nextSort, type SortState } from '../../components/table-logic.js';
import { Skeleton } from './b2-basics.js';
import type { Column, DataMarks } from './b2-table.js';

export interface GridColumn<Row> extends Column<Row> {
  quietLabel?: boolean;
  phone?: 'name' | 'top' | 'bottom' | 'hide';
  reveal?: boolean;
}

const cellPlace = <Row,>(c: GridColumn<Row>) => ({ 'data-phone': c.phone, 'data-reveal': c.reveal || undefined });

export interface GridTableProps<Row> {
  caption: string;
  columns: readonly GridColumn<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  mode?: 'simple' | 'pro';
  sort?: SortState | null;
  onSort?: (next: SortState) => void;
  onRowActivate?: (row: Row) => void;
  empty?: React.ReactNode;
  rowMarks?: (row: Row) => DataMarks;
  headMarks?: DataMarks;
  loadingRows?: number;
  pinFirst?: boolean;
}

const PINNED: React.CSSProperties = { position: 'sticky', insetInlineStart: 0, zIndex: 1, background: 'var(--lit-solid-bg)' };

const OWN_CONTROL = 'a, button, input, select, textarea, label, summary, [role="button"], [role="link"]';

export function GridTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  mode = 'simple',
  sort,
  onSort,
  onRowActivate,
  empty,
  rowMarks,
  headMarks,
  loadingRows,
  pinFirst = false,
}: GridTableProps<Row>) {
  const pin = (index: number) => (pinFirst && index === 0 ? PINNED : undefined);
  const sorts = sort !== undefined && onSort !== undefined;
  const loading = loadingRows !== undefined;
  const activate = (row: Row) => (event: React.MouseEvent<HTMLTableRowElement>) => {
    if (!onRowActivate || (event.target instanceof Element && event.target.closest(OWN_CONTROL))) return;
    onRowActivate(row);
  };
  return (
    <div className="lt-table-scroll" tabIndex={0}>
      <table
        className="lt-table"
        role="grid"
        aria-label={caption}
        data-mode={mode}
        data-phone={columns.some((c) => c.phone) ? 'line' : undefined}
        aria-busy={loading || undefined}
      >
        <thead>
          <tr {...headMarks}>
            {columns.map((c, i) => (
              <th
                style={pin(i)}
                {...c.headMarks}
                {...cellPlace(c)}
                key={c.key}
                scope="col"
                data-align={c.align ?? 'start'}
                aria-sort={sorts && c.sortType ? ariaSortOf(sort ?? null, c.key) : undefined}
                data-said={sorts && c.sortType && !c.quietLabel ? c.label : undefined}
              >
                {c.quietLabel ? (
                  <span className="lt-sr">{c.label}</span>
                ) : sorts && c.sortType ? (
                  <button
                    type="button"
                    className="lt-sort"
                    aria-label={c.sortLabel}
                    onClick={() => onSort(nextSort(sort ?? null, c.key, c.sortType))}
                  >
                    {c.label}
                    <span className="lt-sort-mark" aria-hidden="true">
                      {ariaSortOf(sort ?? null, c.key) === 'none' ? null : (
                        <span className={`lt-arrow lt-arrow-${ariaSortOf(sort ?? null, c.key) === 'ascending' ? 'up' : 'down'}`} />
                      )}
                    </span>
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody onKeyDown={(event) => stepFocus(event, 'a[data-row-link]', 'column')}>
          {loading
            ? Array.from({ length: loadingRows }, (_, index) => (
                <tr key={`ghost-${index}`} data-row="" data-ghost="">
                  {columns.map((c, i) => (
                    <td key={c.key} {...cellPlace(c)} style={pin(i)} data-label={c.label} data-align={c.align ?? 'start'}>
                      <Skeleton shape="text" count={1} />
                    </td>
                  ))}
                </tr>
              ))
            : null}
          {!loading && rows.length === 0 && empty !== undefined ? (
            <tr data-empty="">
              <td colSpan={columns.length}>{empty}</td>
            </tr>
          ) : null}
          {loading
            ? null
            : rows.map((row) => (
                <tr {...rowMarks?.(row)} key={rowKey(row)} data-row="" onClick={onRowActivate ? activate(row) : undefined}>
                  {columns.map((c, i) => (
                    <td
                      {...c.cellMarks?.(row)}
                      {...cellPlace(c)}
                      key={c.key}
                      style={pin(i)}
                      data-label={c.label}
                      data-align={c.align ?? 'start'}
                    >
                      {c.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
        </tbody>
      </table>
    </div>
  );
}
