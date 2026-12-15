import { stepFocus } from '../../components/step-focus.js';
import * as React from 'react';
import { ariaSortOf, nextSort, type SortState } from '../../components/table-logic.js';
type DataMarks = Readonly<Record<`data-${string}`, string | undefined>>;

export interface GridColumn<Row> {
  key: string;
  label: string;
  cell: (row: Row) => React.ReactNode;
  cellMarks?: (row: Row) => DataMarks;
  headMarks?: DataMarks;
  align?: 'start' | 'end';
  sortType?: 'text' | 'decimal';
  sortLabel?: string;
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
  const sorts = sort !== undefined && onSort !== undefined;
  const loading = loadingRows !== undefined;
  const activate = (row: Row) => (event: React.MouseEvent<HTMLTableRowElement>) => {
    if (!onRowActivate || (event.target instanceof Element && event.target.closest(OWN_CONTROL))) return;
    onRowActivate(row);
  };
  return (
    <div className="app-gridscroll" tabIndex={0} role="region" aria-label={caption}>
      <table
        className="app-table app-gridtable"
        data-pin={pinFirst || undefined}
        role="grid"
        aria-label={caption}
        data-mode={mode}
        data-phone={columns.some((c) => c.phone) ? 'line' : undefined}
        aria-busy={loading || undefined}
      >
        <thead>
          <tr {...headMarks}>
            {columns.map((c) => (
              <th
                {...c.headMarks}
                {...cellPlace(c)}
                key={c.key}
                scope="col"
                data-align={c.align ?? 'start'}
                aria-sort={sorts && c.sortType ? ariaSortOf(sort ?? null, c.key) : undefined}
                data-said={sorts && c.sortType && !c.quietLabel ? c.label : undefined}
              >
                {c.quietLabel ? (
                  <span className="app-sr">{c.label}</span>
                ) : sorts && c.sortType ? (
                  <button
                    type="button"
                    className="app-sortkey"
                    aria-label={c.sortLabel}
                    onClick={() => onSort(nextSort(sort ?? null, c.key, c.sortType))}
                  >
                    {c.label}
                    <span aria-hidden="true">{sort?.columnId !== c.key ? '' : sort.direction === 'asc' ? '↑' : '↓'}</span>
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
                  {columns.map((c) => (
                    <td key={c.key} {...cellPlace(c)} data-label={c.label} data-align={c.align ?? 'start'}>
                      <span className="app-skel__bar" />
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
                  {columns.map((c) => (
                    <td
                      {...c.cellMarks?.(row)}
                      {...cellPlace(c)}
                      key={c.key}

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
