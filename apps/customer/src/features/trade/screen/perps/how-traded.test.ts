import { expect, it } from 'vitest';
import type { VenueFill } from '../../venue-api';
import { dayResults, monthSum, VENUE_FILLS_KEPT } from './day-results';
import { closedByDay, closedOn, howTraded } from './how-traded';

const NOW = Date.parse('2026-12-20T12:00:00Z');
let n = 0;
const fill = (
  symbol: string,
  [side, amount, positionBefore]: readonly ['buy' | 'sell', string, string],
  filledAt: string,
  realisedPnl: string | null,
  feeAsset = 'USDC-PERP',
) =>
  ({
    fillId: `f${++n}`,
    venueClientOrderId: null,
    symbol,
    side,
    price: '100',
    amount,
    role: 'taker',
    venueFee: '0.3',
    builderFee: '0.1',
    feeAsset,
    realisedPnl,
    filledAt,
    positionBefore,
  }) as VenueFill;

const FILLS = [
  fill('BTC-PERP', ['buy', '1', '0'], '2026-12-08T08:00:00Z', null),
  fill('BTC-PERP', ['sell', '1', '1'], '2026-12-08T10:00:00Z', '10'),
  fill('ETH-PERP', ['buy', '1', '0'], '2026-12-08T11:00:00Z', null),
  fill('ETH-PERP', ['sell', '1', '1'], '2026-12-08T12:00:00Z', '-5'),
  fill('SOL-PERP', ['buy', '3', '0'], '2026-12-09T20:00:00Z', null),
  fill('SOL-PERP', ['sell', '1', '3'], '2026-12-09T22:00:00Z', '2'),
  fill('SOL-PERP', ['sell', '1', '2'], '2026-12-09T23:59:59Z', '2'),
  fill('SOL-PERP', ['sell', '1', '1'], '2026-12-10T00:00:00Z', '-1'),
  fill('XTRN-PERP', ['buy', '1', '0'], '2026-12-11T08:00:00Z', null),
  fill('XTRN-PERP', ['sell', '2', '1'], '2026-12-11T09:00:00Z', '-3'),
  fill('XTRN-PERP', ['buy', '1', '-1'], '2026-12-12T09:00:00Z', '7'),
  fill('XFEE-PERP', ['buy', '1', '0'], '2026-12-12T10:00:00Z', null, 'XTOK'),
  fill('XFEE-PERP', ['sell', '1', '1'], '2026-12-12T11:00:00Z', '4', 'XTOK'),
];
const settledIn = () => 'USDC';
const byDay = closedByDay(FILLS, settledIn);
const everyTrade = [...byDay.days.values()].flat();

// Catches: a trade closed in parts counted once a part or on the day of its first part, a flip counted as one trade, or a trade with a fee in another asset counted as won; each still types and adds up, and no other test counts trades by day.
it('counts a trade once, on the UTC day it closes, after its own fees', () => {
  const seen = ['08', '09', '10', '11', '12'].map((d) => closedOn(byDay, `2026-12-${d}`)!.map((t) => [t.symbol, t.side, t.afterFees]));
  expect(seen).toEqual([
    [
      ['ETH-PERP', 'long', '-5.8'],
      ['BTC-PERP', 'long', '9.2'],
    ],
    [],
    [['SOL-PERP', 'long', '1.4']],
    [['XTRN-PERP', 'long', '-3.6']],
    [
      ['XFEE-PERP', 'long', null],
      ['XTRN-PERP', 'short', '6.4'],
    ],
  ]);
});

// Catches: a rate, average or factor over the trade whose result nobody knows, or a factor that divides by nothing; every figure is a plain string, and the case above checks only the trades.
it('works the win rate, average and profit factor from the trades it knows, and says how many it left out', () => {
  expect(howTraded(everyTrade)).toEqual({
    leftOut: 1,
    traded: { counted: 5, won: 3, winRate: '0.6', average: '1.52', profitFactor: '1.808510638297872340' },
  });
  expect(howTraded(closedOn(byDay, '2026-12-10')!)).toEqual({
    leftOut: 0,
    traded: { counted: 1, won: 1, winRate: '1', average: '1.4', profitFactor: null },
  });
  expect(howTraded(everyTrade.filter((t) => t.afterFees === null))).toEqual({ traded: null, leftOut: 1 });
});

// Catches: a day's result changed by the fills read from the month before it, which the count of trades needs and the days don't.
it('leaves the days as they were when the month before is read with them', () => {
  const before = [fill('BTC-PERP', ['buy', '1', '0'], '2026-11-30T23:00:00Z', null), ...FILLS];
  const sums = [FILLS, before].map((fills) => monthSum(dayResults(fills, '2026-12', 'USDC', NOW), null));
  expect(sums[0]).toMatchObject({ result: '1', up: 2, down: 2, unknown: 1 });
  expect(sums[1]).toEqual(sums[0]);
});

// Catches: "2 trades" on a day the venue's kept fills cover only in part; the number is right for the fills there are, so nothing but the limit shows it is short.
it('gives no count for a day the kept fills reach only in part', () => {
  const kept = Array.from({ length: VENUE_FILLS_KEPT - FILLS.length }, () =>
    fill('ETH-PERP', ['buy', '0', '0'], '2026-12-08T07:00:00Z', null),
  );
  const cut = closedByDay([...kept, ...FILLS], settledIn);
  expect(closedOn(cut, '2026-12-08')).toBeNull();
  expect(closedOn(cut, '2026-12-10')).toHaveLength(1);
});
