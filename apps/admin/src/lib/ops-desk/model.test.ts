import { describe, expect, it } from 'vitest';
import { displayCell, formatCell, readData, tableCells } from './model';
import type { ReadSpec } from './types';

const base = {
  id: 't',
  title: 't',
  note: 'n',
  module: 'bank',
  procedure: 'x',
  emptyText: 'empty',
  forbiddenText: 'no',
} as const;

const listSpec: ReadSpec = {
  ...base,
  shape: 'list',
  idKey: 'id',
  page: 2,
  columns: [
    { key: 'id', label: 'Id', kind: 'text' },
    { key: 'aprBps', label: 'APR', kind: 'bps' },
    { key: 'termDays', label: 'Term', kind: 'int', nullable: true },
    { key: 'at', label: 'At', kind: 'time', detail: true },
  ],
};
const row = (over: Record<string, unknown> = {}) => ({ id: 'a', aprBps: 1250, termDays: null, at: '2026-10-17T03:00:00.000Z', ...over });

describe('list reader', () => {
  it('shows a text field in its column’s words, keeps the raw value, and refuses a value the words do not list', () => {
    const spec: ReadSpec = { ...listSpec, columns: [{ key: 'id', label: 'Id', kind: 'text', words: { a: 'The first', b: 'The second' } }] };
    const data = readData(spec, [{ id: 'a' }]);
    if (data?.shape !== 'list') throw new Error('list expected');
    const cell = tableCells(data.rows[0]!)[0]!;
    expect(cell.value).toBe('a');
    expect(displayCell(cell)).toBe('The first');
    expect(readData(spec, [{ id: 'c' }])).toBeNull();
  });
  it('refuses the whole read when any row is the wrong shape: no partial table, no invented zero', () => {
    for (const bad of [
      row({ aprBps: '1250' }),
      row({ aprBps: 12.5 }),
      row({ termDays: undefined }),
      row({ termDays: 'x' }),
      row({ at: 'not a time' }),
      row({ id: '' }),
      null,
      'row',
    ]) {
      expect(readData(listSpec, [row(), bad])).toBeNull();
    }
    expect(readData(listSpec, { rows: [] })).toBeNull();
    expect(readData(listSpec, 'nope')).toBeNull();
  });
  it('refuses two rows with one id, since one would be unreachable', () => {
    expect(readData(listSpec, [row(), row()])).toBeNull();
  });
});

describe('record reader', () => {
  const spec: ReadSpec = {
    ...base,
    shape: 'record',
    columns: [
      { key: 'spine.total', label: 'Total', kind: 'int' },
      { key: 'ok', label: 'Ok', kind: 'bool' },
      { key: 'roles', label: 'Roles', kind: 'list' },
      { key: 'rail', label: 'Rail', kind: 'text', nullable: true },
    ],
  };
  it('refuses a wrong type, a non-string list item, a missing path and a non-object', () => {
    const good = { spine: { total: 40 }, ok: true, roles: [], rail: 'x' };
    expect(readData(spec, good)).not.toBeNull();
    for (const bad of [
      { ...good, ok: 'yes' },
      { ...good, roles: [1] },
      { ...good, spine: {} },
      { ...good, spine: { total: '40' } },
      [],
      null,
    ]) {
      expect(readData(spec, bad)).toBeNull();
    }
  });
});

describe('money totals per asset', () => {
  const spec: ReadSpec = {
    ...base,
    shape: 'record',
    columns: [{ key: 'outstandingPrincipal', label: 'Outstanding', kind: 'assetAmounts' }],
  };
  it('reads each total exactly as given and prints them together; none is none, not zero', () => {
    const data = readData(spec, {
      outstandingPrincipal: [
        { assetId: 'USDC', amount: '1000.000000000000000001' },
        { assetId: 'BTC', amount: '0.5' },
      ],
    });
    if (data?.shape !== 'record') throw new Error('record expected');
    expect(formatCell(data.cells[0]!)).toBe('1000.000000000000000001 USDC, 0.5 BTC');
    const empty = readData(spec, { outstandingPrincipal: [] });
    if (empty?.shape !== 'record') throw new Error('record expected');
    expect(formatCell(empty.cells[0]!)).toBe('none');
  });
  it('a total that is a number, or an entry missing its asset, makes the whole read unreadable', () => {
    expect(readData(spec, { outstandingPrincipal: [{ assetId: 'USDC', amount: 1000 }] })).toBeNull();
    expect(readData(spec, { outstandingPrincipal: [{ amount: '1' }] })).toBeNull();
    expect(readData(spec, { outstandingPrincipal: 'none' })).toBeNull();
  });
});

describe('a field the service promises is always null', () => {
  const spec: ReadSpec = {
    ...base,
    shape: 'record',
    columns: [{ key: 'rate', label: 'Rate', kind: 'text', nullable: true, alwaysNull: true }],
  };
  it('any other value, including a zero, makes the whole read unreadable instead of being printed', () => {
    for (const rate of ['0', '0.5', '', 0]) expect(readData(spec, { rate }), String(rate)).toBeNull();
    expect(readData(spec, {})).toBeNull();
  });
});

describe('a list whose service gives a page marker', () => {
  const spec: ReadSpec = { ...listSpec, page: 2, cursorKey: 'nextCursor', rowsKey: 'items' };
  it('an answer without the marker, or with one that is not a string or null, is unreadable', () => {
    expect(readData(spec, { items: [row()] })).toBeNull();
    expect(readData(spec, { items: [row()], nextCursor: 5 })).toBeNull();
  });
});

describe('rowsWhere keeps only the rows of one subject (a KYC case’s documents)', () => {
  const spec: ReadSpec = {
    id: 'x',
    title: 'x',
    note: 'x',
    module: 'identity',
    procedure: 'kyc.listDocuments',
    shape: 'list',
    idKey: 'id',
    page: 3,
    rowsWhere: { key: 'reviewRecordId', equals: 'r1' },
    columns: [
      { key: 'id', label: 'Id', kind: 'text' },
      { key: 'reviewRecordId', label: 'Verification', kind: 'text', nullable: true },
    ],
    emptyText: 'none',
    forbiddenText: 'no',
  };
  it('lists only matching rows, judges a full page on what the service sent, and still refuses a malformed row', () => {
    const data = readData(spec, [
      { id: 'a', reviewRecordId: 'r1' },
      { id: 'b', reviewRecordId: null },
      { id: 'c', reviewRecordId: 'r2' },
    ]);
    expect(data).toMatchObject({ shape: 'list', pageFull: true });
    expect(data?.shape === 'list' ? data.rows.map((r) => r.id) : null).toEqual(['a']);
    expect(readData(spec, [{ id: 'a', reviewRecordId: 'r1' }, { id: 'b' }])).toBeNull();
    expect(readData(spec, [{ id: 'b', reviewRecordId: 'r2' }])).toMatchObject({ shape: 'list', rows: [], pageFull: false });
  });
});
