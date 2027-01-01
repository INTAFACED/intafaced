/** What the lists say about the stop of a coin that was reached and didn't sell: somebody counts on it, so it may not fall silent. */
import { expect, it } from 'vitest';
import { dec, type Scaled } from '../../../data/decimal';
import type { StopRow } from './coin-stops';
import { coinAtStops, guarding, ifMoved, withWaits } from '../../base/if-moved';
import { endsOf } from './owned';

const parse = (text: string): Scaled => dec(text) ?? 0n;
const SET = '2025-01-01T10:00:00.000Z';
const row = (more: Partial<StopRow> = {}): StopRow => ({
  id: 'old',
  kind: 'stop_market',
  symbol: 'SOL-USDC',
  side: 'sell',
  quantity: '2',
  status: 'failed',
  triggerPrice: '60',
  failure: null,
  cancelReason: null,
  createdAt: SET,
  ...more,
});
const ends = (stops: StopRow[], size = '2', boughtAt: number | null = null) =>
  endsOf(parse(size), { stops, lot: '0.01', least: '10', bps: null, cost: null }, [], null, boughtAt);

// Catches: the last unsellable fraction makes a stop look partial even though it covers every lot.
it('counts all tradable lots at their stops and values the dust at the last price', () => {
  const stop = row({ status: 'armed', triggerPrice: '60', quantity: '9.99' });
  const coin = { market: stop.symbol, asset: 'SOL', size: '9.993', value: '699.51', cost: null, stopsRead: 'known' } as const;
  const all = ends([stop], coin.size);
  expect(all.stop?.covers).toBeUndefined();
  expect(all.guards).toEqual([{ price: '60', size: '9.99' }]);
  expect(coinAtStops({ ...coin, ...all })).toEqual({ change: '-99.93', fees: false });
  expect(coinAtStops({ ...coin, ...ends([{ ...stop, quantity: '9.98' }], coin.size) })).toBeNull();
});

// Catches: the stop of a coin with one loss on its own line and another in "If every price moves", which left out the fee of the sale (#22978).
it('a coin loses at its stops what its line says, in a move of every price as well', () => {
  const coin = { market: 'SOL-USDC', asset: 'SOL', size: '9.99', value: '699.3', cost: null, stopsRead: 'known' } as const;
  const stops = [row({ status: 'armed', quantity: '4' }), row({ id: 'b', status: 'armed', triggerPrice: '58', quantity: '5.99' })];
  const own = (bps: Scaled | null) => ({
    ...coin,
    ...endsOf(parse(coin.size), { stops, lot: '0.01', least: '10', bps, cost: null }, [], null),
  });
  const moved = (one: ReturnType<typeof own>, move: string) =>
    ifMoved(
      () => ({ equity: null, openProfit: '0', free: null, positions: [] }),
      [],
      withWaits(
        [{ asset: 'SOL', amount: coin.size, price: '70', value: coin.value, where: 'trading' }],
        [],
        guarding([one]),
        () => 'SOL',
        () => '70',
      ),
      move,
    );
  // 0.07 % of 240, and of 347.42
  const known = own(parse('7'));
  expect(known.guards).toEqual([
    { price: '60', size: '4', fee: '0.168' },
    { price: '58', size: '5.99', fee: '0.243194' },
  ]);
  expect(coinAtStops(known)).toEqual({ change: '-112.291194', fees: true });
  expect(moved(known, '-0.2')).toMatchObject({ change: '-112.291194', fees: true });
  expect(moved(known, '0')).toMatchObject({ change: '0', own: [] });
  expect(moved(own(null), '-0.2')).toMatchObject({ change: '-111.88', fees: false });
});

it('a stop that was set long ago and doesn’t sell now is told, for as long as nothing replaces it', () => {
  expect(ends([row()]).failed?.stop).toBe('60');
  expect(ends([row()], '2', Date.parse(SET) - 1).failed?.stop).toBe('60');
  const newer = row({ id: 'new', status: 'armed', triggerPrice: '55', createdAt: '2026-12-24T10:00:00.000Z' });
  expect(ends([row(), newer])).toMatchObject({ stop: { trigger: '55' }, target: null });
  expect(ends([row(), newer])).not.toHaveProperty('failed');
});

it('it says nothing about coins that were bought after it, or about a rest too small to sell', () => {
  expect(ends([row()], '2', Date.parse(SET) + 1)).not.toHaveProperty('failed');
  expect(ends([row()], '0.006')).not.toHaveProperty('failed');
  expect(ends([row()], '0.1')).not.toHaveProperty('failed');
});
