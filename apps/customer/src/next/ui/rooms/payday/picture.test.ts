import { expect, it } from 'vitest';
import { add, sub } from '../../../base/dec.ts';
import { replayPay, type Budget } from '../../../base/payday.ts';
import type { PastPay } from '../../../plug/payday.ts';
import { movesOf } from './picture.tsx';

const DAY = 86_400_000;
// A Monday, so that the weeks begin in the middle of one.
const now = Date.parse('2026-12-21T09:00:00Z');
const plan: Budget = { fee: '1', startingCash: '150', rent: '800', day: 1, rule: 'percent', amount: '25' };
const past = (days: number, results: readonly [number, string][]): PastPay => ({
  from: now - days * DAY,
  trades: results.map(([ago, result]) => ({ market: 'BTC', openedAt: now - ago * DAY - 1000, closedAt: now - ago * DAY, result })),
  open: [],
  fills: [],
  withdrawals: [],
});

it('draws every payday and every bill once, each from where the one before it ended', () => {
  const r = replayPay(
    past(80, [
      [70, '2400.37'],
      [60, '-900'],
      [40, '3100.11'],
      [12, '700'],
    ]),
    now,
    plan,
  );
  const moves = movesOf(r, plan);
  expect(moves.filter((m) => m.kind === 'bill').map((m) => [m.at, m.to])).toEqual(r.charges.map((c) => [c.at, c.withPay]));
  expect(moves.filter((m) => m.kind === 'payday')).toHaveLength(r.paydays);
  expect(r.paydays).toBeGreaterThan(1);
  let level = plan.startingCash;
  for (const m of moves) {
    expect(m.from).toBe(level);
    if (m.kind === 'bill') expect(sub(m.from, m.to)).toBe(plan.rent);
    level = m.to;
  }
  expect(level).toBe(sub(add(plan.startingCash, r.paid), String(800 * r.charges.length)));
  expect([...moves].sort((a, b) => a.at - b.at)).toEqual(moves);
});

it('pays on a Friday before the bill of the same day, and puts a bill that never fell at the end', () => {
  // 1 January 2027 is a Friday.
  const friday = Date.parse('2027-01-02T09:00:00Z');
  const at = Date.parse('2026-12-28T09:00:00Z');
  const one: PastPay = {
    ...past(0, []),
    from: friday - 20 * DAY,
    trades: [{ market: 'BTC', openedAt: at - 1, closedAt: at, result: '4000' }],
  };
  expect(movesOf(replayPay(one, friday, plan), plan).map((m) => m.kind)).toEqual(['payday', 'bill']);
  const short = replayPay(past(10, [[8, '4000']]), now, plan);
  expect(short.charges).toHaveLength(0);
  expect(movesOf(short, plan).at(-1)).toMatchObject({ kind: 'bill', at: short.today, to: short.ifDueNow!.withPay });
});
