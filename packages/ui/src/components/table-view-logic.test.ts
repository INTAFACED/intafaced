// A table a person arranges: several sort keys, the three-step header press, the kept column order with a column
// added since, and filters that never throw on a bad bound or call an unknown figure zero.
import { describe, expect, it } from 'vitest';
import {
  arrangeColumns,
  decodeSort,
  encodeSort,
  filterAsks,
  filterRows,
  moveColumn,
  pressSort,
  sortRowsBy,
  sortsOf,
  type SortableColumn,
} from './table-logic.js';

interface Row {
  id: string;
  side: string;
  pnl: string | null;
}
const ROWS: Row[] = [
  { id: 'a', side: 'long', pnl: '2' },
  { id: 'b', side: 'short', pnl: null },
  { id: 'c', side: 'long', pnl: '10' },
  { id: 'd', side: 'short', pnl: '-1' },
  { id: 'e', side: 'long', pnl: '2.0' },
];
const COLUMNS: SortableColumn<Row>[] = [
  { id: 'side', sortType: 'text', value: (r) => r.side },
  { id: 'pnl', sortType: 'decimal', value: (r) => r.pnl },
];
const ids = (rows: readonly Row[]) => rows.map((r) => r.id).join('');

describe('sortRowsBy: several keys', () => {
  it('the first key decides, the next breaks its ties, an unknown figure stays last either way', () => {
    expect(
      ids(
        sortRowsBy(ROWS, COLUMNS, [
          { columnId: 'side', direction: 'asc' },
          { columnId: 'pnl', direction: 'desc' },
        ]),
      ),
    ).toBe('caedb');
    expect(
      ids(
        sortRowsBy(ROWS, COLUMNS, [
          { columnId: 'side', direction: 'desc' },
          { columnId: 'pnl', direction: 'asc' },
        ]),
      ),
    ).toBe('dbaec');
  });

  it('ties exact decimals (2 and 2.0) and keeps their own order', () => {
    expect(ids(sortRowsBy(ROWS, COLUMNS, [{ columnId: 'pnl', direction: 'asc' }]))).toBe('daecb');
  });

  it('no keys, or keys naming no column, give the rows back as they came', () => {
    expect(ids(sortRowsBy(ROWS, COLUMNS, []))).toBe('abcde');
    expect(ids(sortRowsBy(ROWS, COLUMNS, [{ columnId: 'gone', direction: 'asc' }]))).toBe('abcde');
  });
});

describe('pressSort: a header press', () => {
  it('alone: the natural way, the other way, then no sort', () => {
    let sorts = pressSort([], { columnId: 'pnl', type: 'decimal' });
    expect(sorts).toEqual([{ columnId: 'pnl', direction: 'desc' }]);
    sorts = pressSort(sorts, { columnId: 'pnl', type: 'decimal' });
    expect(sorts).toEqual([{ columnId: 'pnl', direction: 'asc' }]);
    expect(pressSort(sorts, { columnId: 'pnl', type: 'decimal' })).toEqual([]);
    expect(pressSort([], { columnId: 'side', type: 'text' })).toEqual([{ columnId: 'side', direction: 'asc' }]);
  });

  it('alone on another column: that column alone', () => {
    const two = [
      { columnId: 'side', direction: 'asc' as const },
      { columnId: 'pnl', direction: 'desc' as const },
    ];
    expect(pressSort(two, { columnId: 'pnl', type: 'decimal' })).toEqual([{ columnId: 'pnl', direction: 'desc' }]);
  });

  it('adding: the next key, stepped in its place, dropped on its third step, at most three', () => {
    let sorts = pressSort([], { columnId: 'side', type: 'text' });
    sorts = pressSort(sorts, { columnId: 'pnl', type: 'decimal', add: true });
    expect(sorts).toEqual([
      { columnId: 'side', direction: 'asc' },
      { columnId: 'pnl', direction: 'desc' },
    ]);
    sorts = pressSort(sorts, { columnId: 'pnl', type: 'decimal', add: true });
    expect(sorts[1]).toEqual({ columnId: 'pnl', direction: 'asc' });
    expect(pressSort(sorts, { columnId: 'pnl', type: 'decimal', add: true })).toEqual([{ columnId: 'side', direction: 'asc' }]);
    const full = pressSort(pressSort(sorts, { columnId: 'a', type: 'text', add: true }), { columnId: 'b', type: 'text', add: true });
    expect(full.map((s) => s.columnId)).toEqual(['side', 'pnl', 'a']);
  });

  it('kept as text and read back the same; a blank key reads as none', () => {
    expect(encodeSort({ columnId: 'mark', direction: 'desc' })).toBe('-mark');
    expect(decodeSort('-mark')).toEqual({ columnId: 'mark', direction: 'desc' });
    expect(decodeSort('market')).toEqual({ columnId: 'market', direction: 'asc' });
    expect(decodeSort('-')).toBeNull();
    expect(sortsOf({ sort: ['side', '-pnl'] })).toEqual([
      { columnId: 'side', direction: 'asc' },
      { columnId: 'pnl', direction: 'desc' },
    ]);
  });

  it('a cleared sort stays cleared; no kept sort is the table’s own', () => {
    const opening = [{ columnId: 'market', direction: 'asc' as const }];
    expect(sortsOf({ sort: [] }, opening)).toEqual([]);
    expect(sortsOf({}, opening)).toEqual(opening);
  });
});

describe('arrangeColumns: the kept order', () => {
  const cols = [
    { key: 'market', fixed: 'start' as const },
    { key: 'size' },
    { key: 'mark' },
    { key: 'pnl' },
    { key: 'actions', fixed: 'end' as const },
  ];
  const keys = (c: readonly { key: string }[]) => c.map((x) => x.key);

  it('the kept order and hidden columns; fixed columns never move or hide', () => {
    expect(keys(arrangeColumns(cols, ['pnl', 'size', 'mark', 'market'], ['mark', 'actions']))).toEqual([
      'market',
      'pnl',
      'size',
      'actions',
    ]);
  });

  it('a column added since keeps its place after the one before it', () => {
    expect(keys(arrangeColumns(cols, ['pnl', 'size']))).toEqual(['market', 'pnl', 'size', 'mark', 'actions']);
    expect(keys(arrangeColumns(cols, ['mark', 'pnl']))).toEqual(['market', 'size', 'mark', 'pnl', 'actions']);
  });

  it('moves one free column one place, never past the ends', () => {
    expect(moveColumn(['size', 'mark', 'pnl'], 'pnl', -1)).toEqual(['size', 'pnl', 'mark']);
    expect(moveColumn(['size', 'mark', 'pnl'], 'size', -1)).toEqual(['size', 'mark', 'pnl']);
    expect(moveColumn(['size', 'mark', 'pnl'], 'pnl', 1)).toEqual(['size', 'mark', 'pnl']);
  });
});

describe('filterRows', () => {
  it('text matches without case, a choice matches whole', () => {
    expect(ids(filterRows(ROWS, COLUMNS, { side: { has: 'LON' } }))).toBe('ace');
    expect(ids(filterRows(ROWS, COLUMNS, { side: { in: ['short'] } }))).toBe('bd');
  });

  it('a range compares exact decimals, open at either end, and an unknown figure is in no range', () => {
    expect(ids(filterRows(ROWS, COLUMNS, { pnl: { min: '2' } }))).toBe('ace');
    expect(ids(filterRows(ROWS, COLUMNS, { pnl: { min: '-1', max: '2.00' } }))).toBe('ade');
  });

  it('a bound that is not a plain decimal, or a blank filter, asks nothing and never throws', () => {
    expect(ids(filterRows(ROWS, COLUMNS, { pnl: { min: '1,000', max: 'x' } }))).toBe('abcde');
    expect(ids(filterRows(ROWS, COLUMNS, { side: { has: '  ' }, pnl: {} }))).toBe('abcde');
    expect(filterAsks({ in: [] })).toBe(false);
    expect(filterAsks({ max: '5' })).toBe(true);
  });

  it('every filter at once', () => {
    expect(ids(filterRows(ROWS, COLUMNS, { side: { has: 'long' }, pnl: { max: '2' } }))).toBe('ae');
  });
});
