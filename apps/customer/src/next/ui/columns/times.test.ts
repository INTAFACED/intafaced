/** What lies where once the prices have moved. */
import { expect, it } from 'vitest';
import { ifMoved, withWaits } from '../../base/if-moved.ts';
import { toPixel } from '../../base/dec.ts';
import type { Holding } from '../../plug.ts';
import { coinsThere, comesTo, leftFor, sampleShare, Times, tradeShare } from './times.tsx';

const btc = (where: Holding['where'], price = '100') => ({ asset: 'BTC', amount: '1', price, value: price, where });
const noTrades = (): never => {
  throw new Error('no trade is open');
};
const market = (id: string): string | null => id.split('/')[0] ?? null;

// Catches: the wallet losing money because a stop sold coins in the trading account, and coins that were bought on the way standing nowhere,
// so that the places on the Money page don't add up to the total above them (review of #17739).
it('puts what is sold and bought on the way into the trading account, and leaves the other places alone', () => {
  const held = [btc('wallet'), btc('trading')],
    stop = withWaits(held, [], [{ market: 'BTC/USDC', price: '90', size: '1' }], market, () => '100'),
    fell = ifMoved(noTrades, [], stop, '-0.2');
  expect(coinsThere(held, fell.own, -0.2)).toEqual([
    { asset: 'BTC', where: 'wallet', value: 80 },
    { asset: 'BTC', where: 'trading', value: 0 },
  ]);
  expect(fell.own.map((x) => x.cash)).toEqual(['90']);

  // One more is on its way there: it moves with the price, and the stop sells only what lies there already.
  const coming = { ...btc('trading'), amount: '0.1', value: '10', onItsWay: true as const },
    two = [coming, btc('trading')],
    with10 = ifMoved(
      noTrades,
      [],
      withWaits(two, [], [{ market: 'BTC/USDC', price: '90', size: '1' }], market, () => '100'),
      '-0.2',
    );
  expect(coinsThere(two, with10.own, -0.2).map((x) => x.value)).toEqual([8, 0]);
  expect(with10.change).toBe('-12');

  // Nothing is held, or only in the wallet: what the buy brings lies in the trading account either way.
  const buy = [{ market: 'ETH/USDC', side: 'buy' as const, price: '900', size: '1' }];
  for (const eth of [[], [{ asset: 'ETH', amount: '1', price: '1000', value: '1000', where: 'wallet' as const }]]) {
    const there = ifMoved(
        noTrades,
        [],
        withWaits(eth, buy, [], market, () => '1000'),
        '-0.2',
      ),
      places = coinsThere(eth, there.own, -0.2);
    expect(places.filter((x) => x.where === 'trading')).toEqual([{ asset: 'ETH', where: 'trading', value: 800 }]);
    // All places together changed by what the calculation says changed.
    const before = eth.reduce((n, x) => n + Number(x.value), 0),
      cash = there.own.reduce((n, x) => n + toPixel(x.cash), 0);
    expect(places.reduce((n, x) => n + (x.value ?? 0), 0) + cash - before).toBeCloseTo(toPixel(there.change!), 6);
  }
});

// Catches: dividing the current share first erased a small lot before the historical price was applied.
it('preserves a small place in a large historical balance and rejects an undefined share', () => {
  expect(sampleShare(2e18, '0.49', '1000000000000000000')).toBe(0.98);
  expect(sampleShare(0, '0', '0')).toBe(0);
  expect(sampleShare(100, '0', '0')).toBeNull();
});

// Catches: rows of the past view that don't add up to the total above them, and a dash for the dollars in trading of a new account (#18908).
it('gives the dollars in trading of then as what is left of the total, unless the record says that a piece is missing', () => {
  expect(leftFor(8920.67, 125, 8792)).toBeCloseTo(8795.67, 6);
  expect(leftFor(8920.67, 125, null)).toBeCloseTo(8795.67, 6);
  expect(leftFor(8920.67, null, 8792)).toBe(8792);
  expect(leftFor(null, 125, null)).toBeNull();
  // A coin that nobody listed would hide in the dollars.
  expect(leftFor(8920.67, 125, 8000)).toBe(8000);
  expect(leftFor(100, 125, null)).toBeNull();
});

// Catches: the total of a move with what an idea loses in it, over a row "With your ideas" that stands still (31 Dec 2026).
it('puts what the ideas lose with the ideas, and what the trades lose into trading', () => {
  const move = { trades: -30, byIdeas: -4.93, own: [] };
  expect(['trading', 'ideas', 'wallet', 'savings'].map((where) => comesTo(where, move))).toEqual([-30, -4.93, 0, 0]);
});

// Catches: a trade's own row on Home naming where a move ends it in other words than the answer above it ("stopped", "forced").
it('a trade that ends on the way is called after what ends it, in the words of the answer above it', () => {
  const at = (end: string) => tradeShare({ trade: () => ({ made: 1, share: 0.1, end }) }, 'BTC-PERP')[0];
  expect(['stop', 'target', 'liquidation'].map(at)).toEqual(['stop loss', 'take profit', 'liquidation']);
});

// Catches: a trade's row at +$597 under a scrub to its take profit, beside +$593.76 on the line of that take profit (#22978).
it('a trade that ends on the way has paid its closing fee in its own row too', () => {
  const made = (fee?: string) => {
    const times: Times = Object.assign(Object.create(Times.prototype), {
      at: { is: 'if', move: 0.2 },
      engine: { now: { positions: new Map([['BTC-PERP', { entry: '60000', size: '0.1', leverage: '1' }]]) } },
    });
    const ends = [{ market: 'BTC-PERP', profit: '900', ends: 'target', ...(fee ? { feesThere: fee } : {}) }];
    Object.defineProperty(times, 'ahead', { value: { ends } });
    return times.trade('BTC-PERP').made;
  };
  expect(made('3.8')).toBe(896.2);
  expect(made()).toBe(900);
});
