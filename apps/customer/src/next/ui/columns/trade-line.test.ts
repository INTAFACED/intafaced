import { expect, it } from 'vitest';
import type { Trade } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';
import { lastOf, madeBy, onlyFee, partOf } from './trade-line.ts';

const line = (id: string, at: number, words: string, amount: string, effect: string, trade?: string): Line => ({
  id,
  at,
  words,
  amount,
  effect,
  what: 'trade',
  market: 'XRP-PERP',
  state: 'done',
  more: null,
  asset: 'USDC',
  fee: '0.09',
  where: 'trading',
  ...(trade ? { trade } : {}),
});
const over = { id: 'a', closedAt: 9000, result: '-0.1' } as Trade;

// Catches: a trade that lost by its fees and read "+$0.36" on the phone, because the exchange's own figure leaves the fee out (seen on the beta).
it('says what a trade made with every fee inside, once, on its last line', () => {
  const [end, half, start] = [
      line('3', 9000, 'XRP-PERP sold', '0.36', '0.293', 'a'),
      line('2', 5000, 'XRP-PERP sold', '-0.112', '-0.156', 'a'),
      line('1', 1000, 'XRP-PERP bought', '0', '-0.13', 'a'),
    ],
    last = lastOf([end, half, start], new Map([['a', over]])),
    says = (l: Line, t?: Trade) => madeBy(l, t, partOf(l, t, last.has(l.id)));
  expect([...last]).toEqual(['3']);
  expect([end, half].map((l) => says(l, over))).toEqual(['-0.1', '-0.156']);
  expect([end, half, start].map((l) => onlyFee(l, over, partOf(l, over, last.has(l.id))))).toEqual([false, false, true]);
  // Half of a trade that is still open belongs to no trade yet: also there the fee is inside.
  expect(says(line('4', 9500, 'XRP-PERP sold', '124.11', '122.89'))).toBe('122.89');
});
