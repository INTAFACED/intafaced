/**
 * Pure logic behind Table: sorting (money-safe), selection and keyboard row navigation.
 * No React here, so every rule can be unit-tested without a DOM.
 *
 * Money is a decimal STRING. Sorting a money column compares scaled bigints, never floats, so
 * "0.1" and "0.10" tie and an 18-decimal value is never rounded into its neighbour.
 */
import type { Density } from './density.js';

export type SortDirection = 'asc' | 'desc';
export interface SortState {
  columnId: string;
  direction: SortDirection;
}

/** How a sortable column compares its values. `decimal` is for money and quantities. */
export type SortType = 'text' | 'decimal';

/** Row heights in px that the virtualiser needs. tokens.test-style check in table.test.tsx keeps these equal to the --if-table-row-h tokens. */
export const ROW_PX: Record<Density, number> = { dense: 32, comfortable: 40 };
export const HEAD_PX: Record<Density, number> = { dense: 28, comfortable: 30 };

interface ParsedDecimal {
  negative: boolean;
  int: string;
  frac: string;
}

const DECIMAL = /^([+-]?)(\d+)(?:\.(\d+))?$/;

function parseDecimal(value: string): ParsedDecimal | null {
  const m = DECIMAL.exec(value.trim());
  if (!m) return null;
  return { negative: m[1] === '-', int: m[2] ?? '0', frac: m[3] ?? '' };
}

/**
 * Compares two decimal strings exactly. Returns a negative, zero or positive integer.
 * Both must be plain decimals ("-12.50", "0.000000000000000001"); anything else is the caller's job
 * to filter out first (see compareValues, which sends unparseable text to the end).
 */
export function compareDecimal(a: string, b: string): number {
  const pa = parseDecimal(a);
  const pb = parseDecimal(b);
  if (!pa || !pb) throw new Error('compareDecimal needs plain decimal strings');
  const scale = Math.max(pa.frac.length, pb.frac.length);
  const toBig = (p: ParsedDecimal): bigint => {
    const n = BigInt(`${p.int}${p.frac.padEnd(scale, '0')}`);
    return p.negative ? -n : n;
  };
  const x = toBig(pa);
  const y = toBig(pb);
  return x < y ? -1 : x > y ? 1 : 0;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Compares two cell values for sorting. `null`, empty and unparseable money always sort LAST,
 * whichever direction is asked for: an unknown value is never "the smallest" and never "zero".
 * Returns the comparison for ascending order plus whether either side was missing, so the caller
 * can keep missing values at the end for descending order too.
 */
export function compareValues(a: string | null, b: string | null, type: SortType): { order: number; missing: boolean } {
  const aMissing = a == null || a === '' || (type === 'decimal' && parseDecimal(a) === null);
  const bMissing = b == null || b === '' || (type === 'decimal' && parseDecimal(b) === null);
  if (aMissing || bMissing) {
    return { order: aMissing && bMissing ? 0 : aMissing ? 1 : -1, missing: true };
  }
  return { order: type === 'decimal' ? compareDecimal(a, b) : collator.compare(a, b), missing: false };
}

export interface SortableColumn<Row> {
  id: string;
  sortType?: SortType;
  /** The value to sort by. Defaults to `value`, the text the cell shows. */
  sortValue?: (row: Row) => string | null;
  value?: (row: Row) => string | null;
}

const warned = new Set<string>();

/**
 * A decimal column whose text is not a plain decimal ("1,000.00", "$12", "+1.5%") would be sorted to the end as if
 * unknown, which looks like a sort bug and hides real values. Say so once per column. The fix is on the screen:
 * give the column a plain-decimal `value` or `sortValue` and put the formatting in `cell`.
 */
function warnUnparseable<Row>(rows: readonly Row[], read: (row: Row) => string | null, columnId: string): void {
  if (warned.has(columnId)) return;
  for (const row of rows) {
    const v = read(row);
    if (v != null && v !== '' && parseDecimal(v) === null) {
      warned.add(columnId);
      console.error(
        `Table column "${columnId}" is a decimal column but "${v}" is not a plain decimal, so it sorts as unknown. Use sortValue with a plain decimal string and format in cell.`,
      );
      return;
    }
  }
}

/** Returns a new array sorted by the active column. Stable. Missing values stay at the end in both directions. */
export function sortRows<Row>(rows: readonly Row[], columns: readonly SortableColumn<Row>[], sort: SortState | null): Row[] {
  return sortRowsBy(rows, columns, sort ? [sort] : []);
}

/**
 * What a click on a sortable header does. A new column starts in its natural direction
 * (money and figures: largest first; text: A to Z). Clicking the active column flips it.
 */
export function nextSort(current: SortState | null, columnId: string, type: SortType = 'text'): SortState {
  if (current && current.columnId === columnId) {
    return { columnId, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { columnId, direction: type === 'decimal' ? 'desc' : 'asc' };
}

/** Several sort keys, read once per row: the first decides, each next one breaks the ties before it; missing values last. */
export function sortRowsBy<Row>(rows: readonly Row[], columns: readonly SortableColumn<Row>[], sorts: readonly SortState[]): Row[] {
  const keys = sorts.flatMap((s) => {
    const column = columns.find((c) => c.id === s.columnId);
    const read = column?.sortValue ?? column?.value;
    return column && read ? [{ id: column.id, read, type: column.sortType ?? 'text', sign: s.direction === 'asc' ? 1 : -1 }] : [];
  });
  if (keys.length === 0) return [...rows];
  for (const k of keys) if (k.type === 'decimal') warnUnparseable(rows, k.read, k.id);
  return rows
    .map((row, index) => ({ row, index, values: keys.map((k) => k.read(row)) }))
    .sort((x, y) => {
      for (const [i, key] of keys.entries()) {
        const { order, missing } = compareValues(x.values[i] ?? null, y.values[i] ?? null, key.type);
        if (order !== 0) return missing ? order : order * key.sign;
      }
      return x.index - y.index;
    })
    .map((entry) => entry.row);
}

/** The most sort keys a table holds at once. */
const MAX_SORT_KEYS = 3;

/** One header press: the column, how it sorts, and whether it adds the next key (Shift, or the menu's "then by"). */
export interface SortPress {
  columnId: string;
  type?: SortType | undefined;
  add?: boolean;
}

/**
 * A header press. Alone, three steps on one column: its natural way (figures largest first, text A to Z), the other way,
 * then none (the table's own order). With `add` (Shift, or the menu's "then by") the column becomes the next key after the
 * ones in force, stepping the same three ways in its place; past `MAX_SORT_KEYS` keys the newest is dropped.
 */
export function pressSort(current: readonly SortState[], press: SortPress): SortState[] {
  const { columnId, type = 'text', add = false } = press;
  const natural: SortDirection = type === 'decimal' ? 'desc' : 'asc';
  const other: SortDirection = natural === 'asc' ? 'desc' : 'asc';
  const was = current.find((s) => s.columnId === columnId);
  const next: SortState | null = !was
    ? { columnId, direction: natural }
    : was.direction === natural
      ? { columnId, direction: other }
      : null;
  if (!add) {
    if (current[0]?.columnId !== columnId) return [{ columnId, direction: natural }];
    return next ? [next] : [];
  }
  if (!next) return current.filter((s) => s.columnId !== columnId);
  return was ? current.map((s) => (s.columnId === columnId ? next : s)) : [...current, next].slice(0, MAX_SORT_KEYS);
}

/** A sort key as a table's kept view writes it: the column's key, `-` before it for the other way (`-mark`). */
export function encodeSort(sort: SortState): string {
  return sort.direction === 'desc' ? `-${sort.columnId}` : sort.columnId;
}

export function decodeSort(text: string): SortState | null {
  const columnId = text.startsWith('-') ? text.slice(1) : text;
  return columnId === '' ? null : { columnId, direction: text.startsWith('-') ? 'desc' : 'asc' };
}

/** One column's filter: its text contains (`has`), its figure lies within (`min`, `max`, either open), or it is one of (`in`). */
export type ColumnFilter = { has: string } | { min?: string; max?: string } | { in: readonly string[] };

/**
 * How a person has arranged one table, as it is kept: the free columns' order, the hidden ones, widths in CSS pixels, the
 * sort keys (`encodeSort`, first decides) and the filters by column. Every field optional: a field left out is the
 * table's own default. `sort: []` is "no sort", kept as such (not the default sort).
 */
export interface TableView {
  order?: readonly string[];
  hide?: readonly string[];
  w?: Readonly<Record<string, number>>;
  sort?: readonly string[];
  filter?: Readonly<Record<string, ColumnFilter>>;
}

/** The kept view's sort keys, or `fallback` when it keeps none. */
export function sortsOf(view: TableView, fallback: readonly SortState[] = []): SortState[] {
  if (!view.sort) return [...fallback];
  return view.sort.flatMap((s) => {
    const sort = decodeSort(s);
    return sort ? [sort] : [];
  });
}

/**
 * The columns in the kept order, the hidden ones left out. A column the table gained since keeps its place after the one
 * before it; a `fixed` column never moves or hides (`start` before every free one, `end` after).
 */
export function arrangeColumns<C extends { key: string; fixed?: 'start' | 'end' }>(
  columns: readonly C[],
  order: readonly string[] = [],
  hidden: readonly string[] = [],
): C[] {
  const free = columns.filter((c) => !c.fixed);
  const rank = new Map(order.map((key, i) => [key, i]));
  const placed = free.filter((c) => rank.has(c.key)).sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0));
  free.forEach((c, i) => {
    if (rank.has(c.key)) return;
    const before = free
      .slice(0, i)
      .reverse()
      .find((p) => placed.includes(p));
    placed.splice(before ? placed.indexOf(before) + 1 : 0, 0, c);
  });
  return [
    ...columns.filter((c) => c.fixed === 'start'),
    ...placed.filter((c) => !hidden.includes(c.key)),
    ...columns.filter((c) => c.fixed === 'end'),
  ];
}

/** A free column moved one place among the free columns (`by` -1: earlier, 1: later); the whole order, as it is kept. */
export function moveColumn(freeKeys: readonly string[], key: string, by: -1 | 1): string[] {
  const keys = [...freeKeys];
  const at = keys.indexOf(key);
  const to = at + by;
  const other = keys[to];
  if (at < 0 || other === undefined) return keys;
  keys[at] = other;
  keys[to] = key;
  return keys;
}

/**
 * A free column dragged onto another: `key` taken out of the free order and put just before `target` (`after`: just after
 * it); the whole order, as it is kept. A column dropped on itself, or a key or target the order lacks, leaves it as it is.
 */
export function placeColumn(
  freeKeys: readonly string[],
  { key, target, after }: { key: string; target: string; after: boolean },
): string[] {
  const keys = [...freeKeys];
  if (key === target || !keys.includes(key) || !keys.includes(target)) return keys;
  const rest = keys.filter((k) => k !== key);
  rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, key);
  return rest;
}

/** Whether a filter asks anything: an empty text, an empty choice or two blank bounds ask nothing. */
export function filterAsks(filter: ColumnFilter): boolean {
  if ('has' in filter) return filter.has.trim() !== '';
  if ('in' in filter) return filter.in.length > 0;
  return boundOf(filter.min) !== null || boundOf(filter.max) !== null;
}

const boundOf = (text: string | undefined): string | null => (text !== undefined && parseDecimal(text) ? text.trim() : null);

/**
 * The rows every filter keeps. Text matches without case; a range compares exact decimals (a bound that is not a plain
 * decimal asks nothing, and a row whose figure is unknown is not in any range); a choice matches the value whole.
 */
export function filterRows<Row>(
  rows: readonly Row[],
  columns: readonly SortableColumn<Row>[],
  filters: Readonly<Record<string, ColumnFilter>>,
): Row[] {
  const tests = Object.entries(filters).flatMap(([id, filter]): ((row: Row) => boolean)[] => {
    const column = columns.find((c) => c.id === id);
    const read = column?.sortValue ?? column?.value;
    if (!read || !filterAsks(filter)) return [];
    if ('has' in filter) {
      const needle = filter.has.trim().toLocaleLowerCase();
      return [(row) => (read(row) ?? '').toLocaleLowerCase().includes(needle)];
    }
    if ('in' in filter) {
      const among = new Set(filter.in);
      return [(row) => among.has(read(row) ?? '')];
    }
    const min = boundOf(filter.min);
    const max = boundOf(filter.max);
    return [
      (row) => {
        const v = read(row)?.trim() ?? null;
        if (v === null || parseDecimal(v) === null) return false;
        return (min === null || compareDecimal(v, min) >= 0) && (max === null || compareDecimal(v, max) <= 0);
      },
    ];
  });
  return tests.length === 0 ? [...rows] : rows.filter((row) => tests.every((t) => t(row)));
}

export function ariaSortOf(sort: SortState | null, columnId: string): 'ascending' | 'descending' | 'none' {
  if (!sort || sort.columnId !== columnId) return 'none';
  return sort.direction === 'asc' ? 'ascending' : 'descending';
}

/** Toggle one id in a selection. `single` replaces the selection; `multiple` adds or removes. */
export function toggleSelection(selected: ReadonlySet<string>, id: string, mode: 'single' | 'multiple'): Set<string> {
  if (mode === 'single') return selected.has(id) && selected.size === 1 ? new Set() : new Set([id]);
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** State of the header "select all" box for the rows currently loaded. */
export function allSelectedState(selected: ReadonlySet<string>, ids: readonly string[]): 'all' | 'some' | 'none' {
  if (ids.length === 0) return 'none';
  let count = 0;
  for (const id of ids) if (selected.has(id)) count += 1;
  return count === 0 ? 'none' : count === ids.length ? 'all' : 'some';
}

export function toggleAll(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  return allSelectedState(selected, ids) === 'all'
    ? new Set([...selected].filter((id) => !ids.includes(id)))
    : new Set([...selected, ...ids]);
}

/** Rows moved by PageUp and PageDown. */
export const PAGE_STEP = 10;

/**
 * Keyboard model for a focused row. Returns the index to focus, `'activate'` for Enter (open the row),
 * `'toggle'` for Space (select or unselect it), or null when the key is not ours.
 * Home and End jump to the first and last row.
 */
export function rowKeyAction(key: string, index: number, count: number): number | 'activate' | 'toggle' | null {
  if (count <= 0) return null;
  const clamp = (n: number) => Math.min(count - 1, Math.max(0, n));
  switch (key) {
    case 'ArrowDown':
      return clamp(index + 1);
    case 'ArrowUp':
      return clamp(index - 1);
    case 'PageDown':
      return clamp(index + PAGE_STEP);
    case 'PageUp':
      return clamp(index - PAGE_STEP);
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    case 'Enter':
      return 'activate';
    case ' ':
      return 'toggle';
    default:
      return null;
  }
}
