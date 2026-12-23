import * as React from 'react';
import { createPortal } from 'react-dom';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import {
  ariaSortOf,
  arrangeColumns,
  decodeSort,
  encodeSort,
  filterAsks,
  filterRows,
  nextSort,
  placeColumn,
  pressSort,
  sortRows,
  sortRowsBy,
  sortsOf,
  type ColumnFilter,
  type SortableColumn,
  type SortState,
  type SortType,
  type TableView,
} from '../../components/table-logic.js';
import { clampWidth, TableViewMenu, withFilter, type ColumnFilterKind, type TableViewWords } from './table-view-menu.js';
import { useWholeColumns } from './whole-columns.js';

export { decodeSort, encodeSort, filterRows, nextSort, pressSort, sortRows, sortRowsBy, sortsOf, withFilter };
export type { ColumnFilter, ColumnFilterKind, SortableColumn, SortState, SortType, TableView, TableViewWords };

export type DataMarks = Readonly<Record<`data-${string}`, string | undefined>>;

export interface Column<Row> {
  key: string;
  label: string;
  cell: (row: Row) => React.ReactNode;
  cellMarks?: (row: Row) => DataMarks;
  headMarks?: DataMarks;
  align?: 'start' | 'end';
  pro?: boolean;
  ltr?: boolean;
  sortType?: SortType;
  sortLabel?: string;
  fixed?: 'start' | 'end';
  chooserLabel?: string;
}

export interface TableViewControl {
  value: TableView;
  onChange: (next: TableView) => void;
  sorts: readonly SortState[];
  filters?: Readonly<Record<string, ColumnFilterKind>>;
  total: number;
  words: TableViewWords;
  keyAt?: HTMLElement | null;
}

export interface VirtualRows {
  estimate: number;
  after?: number;
  overscan?: number;
}

/**
 * Keeps a row as it was drawn while nothing it shows has changed. `drawnFrom` lists everything besides the row
 * that the cells, marks and labels read; a handler in a cell has to reach the newest state by itself.
 */
export interface KeptRows<Row> {
  same: (before: Row, after: Row) => boolean;
  drawnFrom: readonly unknown[];
}

interface TableBase<Row> {
  caption: string;
  columns: readonly Column<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  mode?: 'simple' | 'pro';
  rowHref?: (row: Row) => string;
  selected?: string;
  sort?: SortState | null;
  onSort?: (next: SortState) => void;
  empty?: React.ReactNode;
  rowMarks?: (row: Row) => DataMarks;
  emptyMarks?: DataMarks;
  dense?: boolean;
  scroll?: boolean;
  headMarks?: DataMarks;
  busy?: boolean;
  view?: TableViewControl;
  keep?: KeptRows<Row>;
}

export type TableProps<Row> = TableBase<Row> &
  (
    | {
        onSelect?: (key: string) => void;
        virtual?: never;
      }
    | { virtual?: VirtualRows; onSelect?: never }
  );

const LINK = '[data-row-link], .lt-row-link';
const ROW_KEEPS = 'a, button, input, select, textarea, label, dialog, [role="dialog"], [role="menu"]';

export function rowStep(key: string, index: number, count: number): number | null {
  const next = key === 'ArrowDown' ? index + 1 : key === 'ArrowUp' ? index - 1 : key === 'Home' ? 0 : key === 'End' ? count - 1 : null;
  return next === null || next < 0 || next >= count || next === index ? null : next;
}

function moveFocus(event: React.KeyboardEvent<HTMLElement>, count: number, reveal?: (index: number) => void) {
  const target = event.target;
  if (!(target instanceof HTMLElement) || !target.matches(LINK)) return;
  const current = Number.parseInt(target.closest<HTMLElement>('tr[data-index]')?.dataset.index ?? '', 10);
  const next = Number.isNaN(current) ? null : rowStep(event.key, current, count);
  if (next === null) return;
  event.preventDefault();
  const body = event.currentTarget;
  const focus = () => body.querySelector<HTMLElement>(`tr[data-index="${next}"] :is(${LINK})`)?.focus();
  if (body.querySelector(`tr[data-index="${next}"]`) || !reveal) focus();
  else {
    reveal(next);
    requestAnimationFrame(() => requestAnimationFrame(focus));
  }
}

type RenderRow<Row> = (row: Row, index: number, extra?: { ref: (node: HTMLTableRowElement | null) => void }) => React.ReactNode;

interface KeptRowProps<Row> {
  row: Row;
  index: number;
  picked: boolean;
  stop: boolean;
  columns: string;
  keep: KeptRows<Row>;
  draw: RenderRow<Row>;
}

class KeptRow<Row> extends React.Component<KeptRowProps<Row>> {
  override shouldComponentUpdate(after: KeptRowProps<Row>) {
    const before = this.props;
    return !(
      before.index === after.index &&
      before.picked === after.picked &&
      before.stop === after.stop &&
      before.columns === after.columns &&
      before.keep.drawnFrom.length === after.keep.drawnFrom.length &&
      before.keep.drawnFrom.every((one, at) => Object.is(one, after.keep.drawnFrom[at])) &&
      after.keep.same(before.row, after.row)
    );
  }
  override render() {
    return this.props.draw(this.props.row, this.props.index);
  }
}

function SortMark({ order }: { order: ReturnType<typeof ariaSortOf> }) {
  const way = order === 'ascending' ? 'up' : order === 'descending' ? 'down' : null;
  return (
    <span className="lt-sort-mark" aria-hidden="true">
      {way && <span className={`lt-arrow lt-arrow-${way}`} />}
    </span>
  );
}

function Spacer({ size, span }: { size: number; span: number }) {
  if (size <= 0) return null;
  return (
    <tr aria-hidden="true" data-spacer="">
      <td colSpan={span} style={{ blockSize: size }} />
    </tr>
  );
}

function WindowBody<Row>({
  rows,
  span,
  virtual,
  renderRow,
}: {
  rows: readonly Row[];
  span: number;
  virtual: VirtualRows;
  renderRow: RenderRow<Row>;
}) {
  const body = React.useRef<HTMLTableSectionElement>(null);
  const [margin, setMargin] = React.useState(0);
  React.useLayoutEffect(() => {
    const measure = () => {
      const top = body.current ? body.current.getBoundingClientRect().top + window.scrollY : 0;
      setMargin((previous) => (Math.abs(previous - top) < 1 ? previous : top));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  });
  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: () => virtual.estimate,
    overscan: virtual.overscan ?? 8,
    scrollMargin: margin,
    initialRect: { width: 0, height: typeof window === 'undefined' ? virtual.estimate * 16 : window.innerHeight },
  });
  const items = virtualizer.getVirtualItems();
  const first = items[0];
  const last = items.at(-1);
  const before = first ? first.start - margin : 0;
  const after = last ? virtualizer.getTotalSize() - (last.end - margin) : virtualizer.getTotalSize();
  return (
    <tbody ref={body} onKeyDown={(event) => moveFocus(event, rows.length, (index) => virtualizer.scrollToIndex(index))}>
      <Spacer size={before} span={span} />
      {items.map((item) => {
        const row = rows[item.index];
        return row === undefined ? null : renderRow(row, item.index, { ref: virtualizer.measureElement });
      })}
      <Spacer size={after} span={span} />
    </tbody>
  );
}

const DEFAULT_WIDTH = 112;
const DRAG_START = 4;

export function Table<Row>({
  caption,
  columns,
  rows,
  rowKey,
  mode = 'simple',
  rowHref,
  selected,
  sort,
  onSort,
  empty,
  rowMarks,
  emptyMarks,
  headMarks,
  busy,
  virtual,
  onSelect,
  dense = false,
  scroll = false,
  view,
  keep,
}: TableProps<Row>) {
  const inMode = columns.filter((c) => mode === 'pro' || !c.pro);
  const cols = view ? arrangeColumns(inMode, view.value.order, view.value.hide) : inMode;
  const sorts = sort !== undefined && onSort !== undefined;
  const windowed = virtual !== undefined && rows.length > (virtual.after ?? 50);
  const body = React.useRef<HTMLTableSectionElement>(null);
  const tableRef = React.useRef<HTMLTableElement>(null);
  const colKeys = cols.map((c) => c.key).join('\n');
  const wholeColumns = useWholeColumns(colKeys);
  const keys = rows.map(rowKey);
  const latest = React.useRef({ keys, onSelect });
  latest.current = { keys, onSelect };
  const stop = Math.max(0, selected === undefined ? 0 : keys.indexOf(selected));
  const focusRow = (index: number) => body.current?.querySelectorAll<HTMLElement>('tr[data-row]')[index]?.focus();
  const onGridKey = (event: React.KeyboardEvent, index: number) => {
    const { keys, onSelect } = latest.current;
    if (!onSelect || event.target !== event.currentTarget) return;
    const step = gridKey(event.key, index, keys.length);
    if (step === null) return;
    event.preventDefault();
    const key = keys[index];
    if (step !== 'pick') focusRow(step);
    else if (key !== undefined) onSelect(key);
  };
  const widths = view?.value.w;
  const sized = widths !== undefined && Object.keys(widths).length > 0;
  const widthOf = (key: string) => widths?.[key] ?? DEFAULT_WIDTH;
  const measure = (): Record<string, number> => {
    const heads = tableRef.current?.querySelectorAll<HTMLElement>(':scope > thead > tr > th') ?? [];
    return Object.fromEntries(cols.map((c, i) => [c.key, clampWidth(heads[i]?.getBoundingClientRect().width ?? DEFAULT_WIDTH)]));
  };
  const resizeFrom = (event: React.PointerEvent<HTMLElement>, index: number) => {
    const table = tableRef.current;
    const key = cols[index]?.key;
    if (!view || !table || key === undefined || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const heads = [...table.querySelectorAll<HTMLElement>(':scope > thead > tr > th')];
    const start = { ...measure(), ...widths };
    const total = cols.reduce((sum, c) => sum + (start[c.key] ?? DEFAULT_WIDTH), 0);
    const from = start[key] ?? DEFAULT_WIDTH;
    const dir = getComputedStyle(table).direction === 'rtl' ? -1 : 1;
    const x0 = event.clientX;
    const edge = event.currentTarget;
    let width = from;
    const draw = (px: number) => {
      heads[index]?.style.setProperty('inline-size', `${px}px`);
      table.style.setProperty('inline-size', `${total - from + px}px`);
    };
    heads.forEach((th, i) => th.style.setProperty('inline-size', `${start[cols[i]?.key ?? ''] ?? DEFAULT_WIDTH}px`));
    table.dataset.sized = '';
    draw(from);
    edge.setPointerCapture?.(event.pointerId);
    const move = (e: PointerEvent) => {
      width = clampWidth(from + dir * (e.clientX - x0));
      draw(width);
    };
    const end = (keep: boolean) => {
      edge.removeEventListener('pointermove', move);
      edge.removeEventListener('pointerup', up);
      edge.removeEventListener('pointercancel', cancel);
      if (keep) view.onChange({ ...view.value, w: { ...start, [key]: width } });
      else {
        heads.forEach((th, i) => th.style.setProperty('inline-size', sized ? `${widthOf(cols[i]?.key ?? '')}px` : ''));
        table.style.setProperty('inline-size', sized ? `${cols.reduce((sum, c) => sum + widthOf(c.key), 0)}px` : '');
        if (!sized) delete table.dataset.sized;
      }
    };
    const up = () => end(true);
    const cancel = () => end(false);
    edge.addEventListener('pointermove', move);
    edge.addEventListener('pointerup', up);
    edge.addEventListener('pointercancel', cancel);
  };
  const dragFrom = (event: React.PointerEvent<HTMLElement>, key: string) => {
    const table = tableRef.current;
    if (
      !view ||
      !table ||
      event.button !== 0 ||
      event.pointerType === 'touch' ||
      (event.target instanceof Element && event.target.closest('.lt-col-edge'))
    )
      return;
    const head = event.currentTarget;
    const free = arrangeColumns(
      inMode.filter((c) => !c.fixed),
      view.value.order,
    ).map((c) => c.key);
    const x0 = event.clientX;
    const y0 = event.clientY;
    let moving = false;
    let drop: { th: HTMLElement; key: string; after: boolean } | null = null;
    const mark = (next: typeof drop) => {
      if (drop?.th !== next?.th || drop?.after !== next?.after) {
        drop?.th.removeAttribute('data-drop');
        next?.th.setAttribute('data-drop', next.after ? 'after' : 'before');
      }
      drop = next;
    };
    const over = (e: PointerEvent) => {
      const rtl = getComputedStyle(table).direction === 'rtl';
      for (const th of table.querySelectorAll<HTMLElement>(':scope > thead > tr > th[data-col-free]')) {
        const r = th.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) continue;
        const k = th.dataset.colKey;
        if (k === undefined || k === key) return null;
        const later = e.clientX > r.left + r.width / 2;
        return { th, key: k, after: rtl ? !later : later };
      }
      return null;
    };
    const move = (e: PointerEvent) => {
      if (!moving && Math.hypot(e.clientX - x0, e.clientY - y0) < DRAG_START) return;
      if (!moving) {
        moving = true;
        head.setAttribute('data-moving', '');
        table.setAttribute('data-moving-col', '');
      }
      mark(over(e));
    };
    const end = (keep: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      head.removeAttribute('data-moving');
      table.removeAttribute('data-moving-col');
      const to = drop;
      mark(null);
      if (!moving) return;
      const swallow = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      if (keep && to) view.onChange({ ...view.value, order: placeColumn(free, { key, target: to.key, after: to.after }) });
    };
    const up = () => end(true);
    const cancel = () => end(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };
  const shownSorts = view ? view.sorts : sort ? [sort] : [];
  const orderOf = (key: string) => (view ? ariaSortOf(view.sorts[0] ?? null, key) : ariaSortOf(sort ?? null, key));
  const markOf = (key: string) => {
    const at = shownSorts.find((s) => s.columnId === key);
    return at ? (at.direction === 'asc' ? 'ascending' : 'descending') : 'none';
  };
  const headSorts = (c: Column<Row>) => Boolean(c.sortType) && (view !== undefined || sorts);
  const pressHead = (c: Column<Row>, add: boolean) => {
    if (view) view.onChange({ ...view.value, sort: pressSort(view.sorts, { columnId: c.key, type: c.sortType, add }).map(encodeSort) });
    else onSort?.(nextSort(sort ?? null, c.key, c.sortType));
  };
  const renderRow: RenderRow<Row> = (row, index, extra) => {
    const key = rowKey(row);
    return (
      <tr
        {...rowMarks?.(row)}
        key={key}
        ref={extra?.ref}
        data-row=""
        data-index={virtual ? index : undefined}
        aria-rowindex={windowed ? index + 2 : undefined}
        data-selected={selected === key || undefined}
        aria-selected={onSelect ? selected === key : undefined}
        tabIndex={onSelect ? (index === stop ? 0 : -1) : undefined}
        onClick={
          onSelect
            ? (event) => {
                if (event.target instanceof Element && event.target.closest(ROW_KEEPS)) return;
                latest.current.onSelect?.(key);
              }
            : undefined
        }
        onKeyDown={onSelect ? (event) => onGridKey(event, index) : undefined}
      >
        {cols.map((c, i) => {
          const content = c.cell(row);
          return (
            <td {...c.cellMarks?.(row)} key={c.key} data-label={c.label} data-align={c.align ?? 'start'}>
              {i === 0 && rowHref ? (
                <a className="lt-row-link" href={rowHref(row)}>
                  <bdi dir={c.ltr ? 'ltr' : undefined} data-ltr={c.ltr ? '' : undefined} className={c.ltr ? 'lt-mono' : undefined}>
                    {content}
                  </bdi>
                </a>
              ) : (
                <bdi dir={c.ltr ? 'ltr' : undefined} data-ltr={c.ltr ? '' : undefined} className={c.ltr ? 'lt-mono' : undefined}>
                  {content}
                </bdi>
              )}
            </td>
          );
        })}
      </tr>
    );
  };
  const noMatch = view !== undefined && rows.length === 0 && view.total > 0;
  const emptyRow =
    rows.length === 0 && (noMatch || empty !== undefined) ? (
      <tr {...(noMatch ? { 'data-no-match': '' } : emptyMarks)} data-empty="">
        <td colSpan={cols.length}>{noMatch ? view.words.noMatch : empty}</td>
      </tr>
    ) : null;
  const table = (
    <table
      ref={view ? tableRef : undefined}
      className={dense ? 'lt-table lt-table-dense' : 'lt-table'}
      data-mode={mode}
      data-view={view ? '' : undefined}
      data-sized={sized ? '' : undefined}
      style={sized ? { inlineSize: `${cols.reduce((sum, c) => sum + widthOf(c.key), 0)}px` } : undefined}
      role={onSelect ? 'grid' : undefined}
      aria-rowcount={windowed ? rows.length + 1 : undefined}
      aria-busy={busy || undefined}
    >
      <caption className="lt-sr">{caption}</caption>
      <thead>
        <tr {...headMarks} aria-rowindex={windowed ? 1 : undefined}>
          {cols.map((c, i) => (
            <th
              {...c.headMarks}
              key={c.key}
              scope="col"
              data-align={c.align ?? 'start'}
              data-col-key={view ? c.key : undefined}
              data-col-free={view && !c.fixed ? '' : undefined}
              style={sized ? { inlineSize: `${widthOf(c.key)}px` } : undefined}
              aria-sort={headSorts(c) ? orderOf(c.key) : undefined}
              data-said={headSorts(c) ? c.label : undefined}
              onPointerDown={view && !c.fixed ? (e) => dragFrom(e, c.key) : undefined}
            >
              {view && !c.fixed ? <span className="lt-col-drag" role="button" aria-hidden="true" /> : null}
              {headSorts(c) ? (
                <button type="button" className="lt-sort" aria-label={c.sortLabel} onClick={(e) => pressHead(c, e.shiftKey)}>
                  {c.label}
                  <SortMark order={view ? markOf(c.key) : orderOf(c.key)} />
                  {view && shownSorts.length > 1 && shownSorts.some((s) => s.columnId === c.key) ? (
                    <span className="lt-sort-rank" aria-hidden="true">
                      {shownSorts.findIndex((s) => s.columnId === c.key) + 1}
                    </span>
                  ) : null}
                </button>
              ) : (
                c.label
              )}
              {view ? <span className="lt-col-edge" aria-hidden="true" onPointerDown={(e) => resizeFrom(e, i)} /> : null}
            </th>
          ))}
        </tr>
      </thead>
      {windowed ? (
        <WindowBody rows={rows} span={cols.length} virtual={virtual} renderRow={renderRow} />
      ) : (
        <tbody ref={body} onKeyDown={virtual ? (event) => moveFocus(event, rows.length) : undefined}>
          {emptyRow}
          {rows.map((row, index) =>
            keep ? (
              <KeptRow
                key={rowKey(row)}
                row={row}
                index={index}
                picked={selected === rowKey(row)}
                stop={index === stop}
                columns={colKeys}
                keep={keep}
                draw={renderRow}
              />
            ) : (
              renderRow(row, index)
            ),
          )}
        </tbody>
      )}
    </table>
  );
  const asked = view !== undefined && askedFilters(view, inMode).length > 0;
  const keyAway = view?.keyAt !== undefined;
  const corner = view !== undefined && !asked && !keyAway;
  const tools =
    view && (asked || !keyAway) ? (
      <TableTools columns={inMode} view={view} count={rows.length} measure={measure} caption={caption} corner={corner} />
    ) : null;
  const awayKey =
    view?.keyAt != null ? createPortal(<TableKey columns={inMode} view={view} measure={measure} caption={caption} />, view.keyAt) : null;
  const drawn = scroll ? (
    <div ref={view ? wholeColumns : undefined} className="lt-table-scroll" tabIndex={0} role="region" aria-label={caption}>
      {corner ? tools : null}
      {table}
    </div>
  ) : (
    table
  );
  if (!view) return drawn;
  return (
    <div className="lt-table-view">
      {corner && scroll ? null : tools}
      {drawn}
      {awayKey}
    </div>
  );
}

function askedFilters<Row>(view: TableViewControl, columns: readonly Column<Row>[]): [string, ColumnFilter][] {
  return Object.entries(view.value.filter ?? {}).filter(([key, f]) => filterAsks(f) && columns.some((c) => c.key === key));
}

function TableTools<Row>({
  columns,
  view,
  count,
  measure,
  caption,
  corner,
}: {
  columns: readonly Column<Row>[];
  view: TableViewControl;
  count: number;
  measure: () => Record<string, number>;
  caption: string;
  corner: boolean;
}) {
  const { value, words } = view;
  const labelOf = (key: string) => {
    const c = columns.find((x) => x.key === key);
    return c ? (c.chooserLabel ?? c.label) : key;
  };
  const asked = askedFilters(view, columns);
  return (
    <div className="lt-table-tools" data-corner={corner ? '' : undefined}>
      {asked.length > 0 ? (
        <>
          <ul className="lt-table-chips">
            {asked.map(([key, f]) => {
              const said = words.filterSaid(labelOf(key), f);
              return (
                <li key={key}>
                  <button type="button" aria-label={words.removeFilter(said)} onClick={() => view.onChange(withFilter(value, key, null))}>
                    {said}
                    <span className="lt-table-chip-x" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
          <span className="lt-table-count" role="status">
            {words.shown(count, view.total)}
          </span>
          <button
            type="button"
            className="lt-table-menu-text"
            onClick={() => {
              const { filter: _gone, ...rest } = value;
              view.onChange(rest);
            }}
          >
            {words.clearFilters}
          </button>
        </>
      ) : null}
      {view.keyAt === undefined ? <TableKey columns={columns} view={view} measure={measure} caption={caption} /> : null}
    </div>
  );
}

function TableKey<Row>({
  columns,
  view,
  measure,
  caption,
}: {
  columns: readonly Column<Row>[];
  view: TableViewControl;
  measure: () => Record<string, number>;
  caption: string;
}) {
  const free = arrangeColumns(
    columns.filter((c) => !c.fixed),
    view.value.order,
  ).map((c) => c.key);
  return (
    <TableViewMenu
      caption={caption}
      columns={columns.map((c) => ({ key: c.key, label: c.chooserLabel ?? c.label, fixed: c.fixed, sortType: c.sortType }))}
      freeOrder={free}
      value={view.value}
      sorts={view.sorts}
      filters={view.filters ?? {}}
      words={view.words}
      onChange={view.onChange}
      measure={measure}
    />
  );
}

export function gridKey(key: string, index: number, count: number): 'pick' | number | null {
  if (key === 'Enter' || key === ' ') return 'pick';
  if (key === 'ArrowDown') return Math.min(count - 1, index + 1);
  if (key === 'ArrowUp') return Math.max(0, index - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}
