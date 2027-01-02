import { expect, it } from 'vitest';
import type { Trade } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';
import { briefTrade, lastOf, madeBy, onlyFee, partOf } from './trade-line.ts';

// Catches an old and a new trade describing the same exit differently in Activity.
it('uses the same exit name on historic and current trade rows', () => {
  for (const word of ['target', 'take profit']) {
    expect(briefTrade(`ETH closed at its ${word} at 3,020`)).toBe('ETH hit its take profit');
  }
  expect(briefTrade('ETH closed by its auto-close')).toBe('ETH hit its stop loss');
});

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

// Catches: "ETH sold −$1.00" above "ETH sold −$0.35" on a day that lost $1.00, because the last sale said the whole trade and the first its own part (seen on a test stack).
it('says only what each sale did where a trade was closed in several, so that the lines add up', () => {
  const sale = (id: string, at: number, more: string) => ({ ...line(id, at, 'ETH-PERP sold', '-0.2', '-0.35', 'b'), more }),
    start = { ...line('1', 1000, 'ETH-PERP bought', '0', '-0.3', 'b'), more: '0.2 at 3001' },
    trade = { id: 'b', closedAt: 9000, size: '0.2', result: '-1' } as Trade,
    lines = [sale('3', 9000, '0.1 at 2999'), sale('2', 5000, '0.1 at 2999'), start],
    says = (all: readonly Line[], t: Trade) => {
      const last = lastOf(all, new Map([['b', t]]));
      return all.map((l) => madeBy(l, t, partOf(l, t, last.has(l.id))));
    };
  expect(says(lines, trade)).toEqual(['-0.35', '-0.35', '-0.3']);
  // Closed at once: the one line that ends it says what all of it made. The order may also have been larger and opened the other side.
  expect(says([sale('3', 9000, '0.2 at 2999'), start], trade)[0]).toBe('-1');
  expect(says([sale('3', 9000, '0.5 at 2999'), start], trade)[0]).toBe('-1');
  // Bought more on the way than was ever held: what was bought counts, not the largest size.
  expect(says([sale('3', 9000, '0.2 at 2999'), sale('2', 5000, '0.1 at 2999'), start], { ...trade, traded: '0.3' })[0]).toBe('-0.35');
});

it('a partial liquidation only reports what that part settled for', () => {
  const part = line('partial', 5000, 'XRP-PERP liquidated', '-0.02', '-0.03', 'a');
  expect(partOf(part, over, false)).toBe(true);
  expect(madeBy(part, over, partOf(part, over, false))).toBe('-0.03');
});
