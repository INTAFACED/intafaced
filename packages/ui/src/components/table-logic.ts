import type { Density } from './density.js';

export type SortDirection = 'asc' | 'desc';
export interface SortState {
  columnId: string;
  direction: SortDirection;
}

export type SortType = 'text' | 'decimal';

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
  sortValue?: (row: Row) => string | null;
  value?: (row: Row) => string | null;
}

const warned = new Set<string>();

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

export function sortRows<Row>(rows: readonly Row[], columns: readonly SortableColumn<Row>[], sort: SortState | null): Row[] {
  return sortRowsBy(rows, columns, sort ? [sort] : []);
}

export function nextSort(current: SortState | null, columnId: string, type: SortType = 'text'): SortState {
  if (current && current.columnId === columnId) {
    return { columnId, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { columnId, direction: type === 'decimal' ? 'desc' : 'asc' };
}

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

const MAX_SORT_KEYS = 3;

export interface SortPress {
  columnId: string;
  type?: SortType | undefined;
  add?: boolean;
}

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

export function encodeSort(sort: SortState): string {
  return sort.direction === 'desc' ? `-${sort.columnId}` : sort.columnId;
}

export function decodeSort(text: string): SortState | null {
  const columnId = text.startsWith('-') ? text.slice(1) : text;
  return columnId === '' ? null : { columnId, direction: text.startsWith('-') ? 'desc' : 'asc' };
}

export type ColumnFilter = { has: string } | { min?: string; max?: string } | { in: readonly string[] };

export interface TableView {
  order?: readonly string[];
  hide?: readonly string[];
  w?: Readonly<Record<string, number>>;
  sort?: readonly string[];
  filter?: Readonly<Record<string, ColumnFilter>>;
}

export function sortsOf(view: TableView, fallback: readonly SortState[] = []): SortState[] {
  if (!view.sort) return [...fallback];
  return view.sort.flatMap((s) => {
    const sort = decodeSort(s);
    return sort ? [sort] : [];
  });
}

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

export function filterAsks(filter: ColumnFilter): boolean {
  if ('has' in filter) return filter.has.trim() !== '';
  if ('in' in filter) return filter.in.length > 0;
  return boundOf(filter.min) !== null || boundOf(filter.max) !== null;
}

const boundOf = (text: string | undefined): string | null => (text !== undefined && parseDecimal(text) ? text.trim() : null);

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

export function toggleSelection(selected: ReadonlySet<string>, id: string, mode: 'single' | 'multiple'): Set<string> {
  if (mode === 'single') return selected.has(id) && selected.size === 1 ? new Set() : new Set([id]);
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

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

export const PAGE_STEP = 10;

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
