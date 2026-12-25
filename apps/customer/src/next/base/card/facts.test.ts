import { describe, expect, it } from 'vitest';
import type { Candle, Trade } from '../../plug.ts';
import { tradesOf } from '../../live/trades-of';
import { facts, type CardMarket } from './facts.ts';

const MIN = 60_000;
const BASE = Date.parse('2026-12-22T10:00:00.000Z');
const atIso = (minute: number) => new Date(BASE + minute * MIN).toISOString();
const market: CardMarket = { base: 'BTC', priceStep: () => '0.1' };

const fill = (minute: number, side: 'buy' | 'sell', amount: string, price: string, positionBefore: string, realisedPnl: string) => ({
  fillId: `f-${minute}`,
  venueClientOrderId: null,
  role: 'taker' as const,
  symbol: 'BTC-PERP',
  side,
  amount,
  price,
  positionBefore,
  realisedPnl,
  venueFee: '0',
  builderFee: '0',
  feeAsset: 'USDC',
  filledAt: atIso(minute),
});

const bars = (count: number, low: number, high: number): Candle[] =>
  Array.from({ length: count }, (_, i) => ({
    t: BASE + i * MIN,
    o: 100,
    h: i === 3 ? high : 100,
    l: i === 2 ? low : 100,
    c: 100,
    v: 10,
  }));

describe('card facts', () => {
  // Catches: dividing by peak size turns a 10% return into 15% and a low of 98 into a positive worst moment.
  it('uses total traded size for return and worst moment after a partial close and re-add', () => {
    const fills = [
      fill(0, 'buy', '2', '100', '0', '0'),
      fill(2, 'sell', '1', '110', '2', '10'),
      fill(4, 'buy', '1', '100', '1', '0'),
      fill(8, 'sell', '2', '110', '2', '20'),
    ];
    const [long] = tradesOf(fills, []);
    expect(long).toMatchObject({ side: 'long', size: '2', traded: '3', entry: '100', exit: '110', result: '30' });
    const out = facts(long!, market, bars(8, 98, 110), '1m');
    expect(out.percent).toBe('+10.00%');
    expect(out.cells.find((c) => c.name === 'Worst moment')?.value).toBe('−2.00%');

    // 1.2 USDC in fees over 300 USDC of entries reduces both percentages by 0.40 points.
    const [withFees] = tradesOf(
      fills.map((one) => ({ ...one, venueFee: '0.3' })),
      [],
    );
    const feeOut = facts(withFees!, market, bars(8, 98, 110), '1m');
    expect(feeOut.percent).toBe('+9.60%');
    expect(feeOut.cells.find((c) => c.name === 'Worst moment')?.value).toBe('−2.40%');
  });

  // Catches: a short's adverse move above entry disappearing after it is partially closed and increased again.
  it('uses all entries when a short is rebuilt', () => {
    const [short] = tradesOf(
      [
        fill(0, 'sell', '2', '100', '0', '0'),
        fill(2, 'buy', '1', '90', '-2', '10'),
        fill(4, 'sell', '1', '100', '-1', '0'),
        fill(8, 'buy', '2', '90', '-2', '20'),
      ],
      [],
    );
    const shortOut = facts(short!, market, bars(8, 90, 102), '1m');
    expect(shortOut.percent).toBe('+10.00%');
    expect(shortOut.cells.find((c) => c.name === 'Worst moment')?.value).toBe('−2.00%');
  });

  // Catches: breaking Trade objects without an explicit `traded` field (single-add trades or fixtures).
  it('falls back to size when traded is absent', () => {
    const simple: Trade = {
      id: 'BTC-PERP:1',
      market: 'BTC-PERP',
      side: 'long',
      size: '2',
      entry: '100',
      exit: '110',
      openedAt: BASE,
      closedAt: BASE + 8 * MIN,
      result: '20',
      ended: 'by hand',
    };
    const out = facts(simple, market, bars(8, 98, 110), '1m');
    expect(out.percent).toBe('+10.00%');
    expect(out.cells.find((c) => c.name === 'Worst moment')?.value).toBe('−2.00%');
  });
});
