export type SortDirection = 'asc' | 'desc';
export interface SortState {
  columnId: string;
  direction: SortDirection;
}

export type SortType = 'text' | 'decimal';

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
  const column = sort ? columns.find((c) => c.id === sort.columnId) : undefined;
  const read = column?.sortValue ?? column?.value;
  if (!sort || !column || !read) return [...rows];
  const type = column.sortType ?? 'text';
  if (type === 'decimal') warnUnparseable(rows, read, column.id);
  const sign = sort.direction === 'asc' ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: read(row) }))
    .sort((x, y) => {
      const { order, missing } = compareValues(x.value, y.value, type);
      if (order !== 0) return missing ? order : order * sign;
      return x.index - y.index;
    })
    .map((entry) => entry.row);
}

export function nextSort(current: SortState | null, columnId: string, type: SortType = 'text'): SortState {
  if (current && current.columnId === columnId) {
    return { columnId, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { columnId, direction: type === 'decimal' ? 'desc' : 'asc' };
}

export function ariaSortOf(sort: SortState | null, columnId: string): 'ascending' | 'descending' | 'none' {
  if (!sort || sort.columnId !== columnId) return 'none';
  return sort.direction === 'asc' ? 'ascending' : 'descending';
}

const PAGE_STEP = 10;

export function rowKeyAction(key: string, index: number, count: number): number | 'activate' | 'stay' | null {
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
    // Taken, so that Space doesn't scroll the list away from the row in focus.
    case ' ':
      return 'stay';
    default:
      return null;
  }
}
