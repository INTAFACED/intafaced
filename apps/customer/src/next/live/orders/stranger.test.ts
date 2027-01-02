import { expect, it } from 'vitest';
import type { Draft, Preview } from '../../plug';
import { asStranger } from './stranger';

const partial = <T>(some: Partial<T>): T => some as T;
/** TEST figures. */
const market = { symbol: 'BTC-PERP', kind: 'perpetual', tickSize: '1', lotSize: '0.0001' } as never,
  quote = { mark: '50000', bid: '49990', ask: '50000' },
  nothing = partial<Preview>({ problems: [{ field: 'account', words: 'Sign in to trade.', weight: 'stops' }], size: null });
const buy = (more: object = {}): Draft =>
  ({
    do: 'open',
    kind: 'market',
    market: 'BTC-PERP',
    side: 'long',
    size: { in: 'quote', amount: '500' },
    stop: '49000',
    target: 'none',
    ...more,
  }) as Draft;

const at = (draft: Draft, fee: string | null = null) => asStranger(draft, nothing, market, quote, 100, fee);
// Catches: a stranger who is promised what the stop costs and reads no amount, one that is rounded the kind way or leaves the fees out, and one that lets
// them go on without an account.
it('says to a stranger what the order buys and what its stop loses', () => {
  // Sized at the worst price it may fill at, 50,500, like the order of an account.
  expect(at(buy())).toMatchObject({ size: '0.0099', price: '50000', bare: { stop: '-9.9', target: null }, problems: nothing.problems });
  // 495 in and 485.1 out at 7 hundredths of a percent: 0.3465 and 0.33957.
  expect(at(buy(), '7')).toMatchObject({
    size: '0.0099',
    ifStop: '-10.58607',
    exits: { stop: '49000', target: null },
    problems: nothing.problems,
  });
  expect(at(buy({ side: 'short', stop: '51000' }), '7').ifStop).toMatch(/^-/);
  expect(at(buy({ stop: 'none' }), '7').ifStop).toBeUndefined();
  expect(at(buy({ stop: '52000' }), '7').ifStop).toBeNull();
});
it('says nothing where a figure is missing', () => {
  for (const [m, q, s] of [
    [null, quote, 100],
    [market, null, 100],
    [market, quote, null],
  ] as const)
    expect(asStranger(buy(), nothing, m, q, s, '7')).toBe(nothing);
  expect(at(buy({ kind: 'limit', price: '49000' }))).toBe(nothing);
});
