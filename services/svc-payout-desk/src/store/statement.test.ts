import { formatAmount, parseAmount, sum } from '@intafaced/money-math';
import type { Statement } from '@intafaced/payout-desk-contract';
import { expect, it } from 'vitest';
import { statementCsv } from './views.js';

const HASH = `0x${'ab'.repeat(32)}` as const;
const line = (n: number, name: string, amount: string, state: Statement['lines'][number]['state']) => ({
  line: n,
  name,
  reference: null,
  address: `0x${String(n).repeat(40)}`,
  amount,
  state,
  logIndex: n,
});
const statement = (lines: Statement['lines'], rest: Partial<Statement> = {}): Statement => ({
  payoutId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  title: 'December',
  firm: { name: 'Falcon', wallet: `0x${'f1'.repeat(20)}` },
  version: 1,
  state: 'paid',
  final: true,
  transaction: { hash: HASH, url: 'https://explorer.example', block: '1' },
  paidAt: '2026-12-25T00:24:00.000Z',
  taken: '10',
  paid: '3',
  returned: '7',
  networkCost: { eth: '0', gas: '0', estimated: false },
  networkCostPaidBy: `0x${'f2'.repeat(20)}`,
  lines,
  check: { matches: true, differences: [], transfersRead: 2 },
  ...rest,
});
const rowsOf = (s: Statement) => {
  const text = statementCsv(s);
  // Without this mark Excel reads the file as Windows text, and "José" as "JosÃ©".
  expect(Array.from(new TextEncoder().encode(text).slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
  const [heading, ...rows] = text.slice(1).trimEnd().split('\r\n');
  const names = heading!.split(',');
  return rows.map((r) => Object.fromEntries(r.split(',').map((c, i) => [names[i]!, c])));
};

it('every row is a person, only somebody who was paid has a time, and paid_usdc adds up to what was paid', () => {
  const s = statement([line(1, 'José', '1.5', 'paid'), line(2, 'Ben', '1.500001', 'paid'), line(3, 'Cid', '7', 'returned')], {
    paid: '3.000001',
  });
  const rows = rowsOf(s);
  expect(rows.map((r) => [r.line, r.name, r.amount_usdc, r.paid_usdc, r.state, r.paid_at])).toEqual([
    ['1', 'José', '1.5', '1.5', 'paid', '2026-12-25T00:24:00.000Z'],
    ['2', 'Ben', '1.500001', '1.500001', 'paid', '2026-12-25T00:24:00.000Z'],
    ['3', 'Cid', '7', '0', 'returned', ''],
  ]);
  expect(formatAmount(sum(rows.map((r) => parseAmount(r.paid_usdc!))))).toBe(s.paid);
});

it('before it counts as paid nobody has a time, and somebody who was refused has 0 as well', () => {
  const lines = [line(1, 'Ada', '3', 'seen'), line(2, 'Ben', '4', 'refused')];
  const rows = rowsOf(statement(lines, { state: 'seen', final: false, returned: '4', taken: '7' }));
  expect(rows.map((r) => [r.name, r.amount_usdc, r.paid_usdc, r.state, r.paid_at])).toEqual([
    ['Ada', '3', '3', 'seen', ''],
    ['Ben', '4', '0', 'refused', ''],
  ]);
});
