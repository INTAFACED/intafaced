/** What the lists say about the stop of a coin that was reached and didn't sell: somebody counts on it, so it may not fall silent. */
import { expect, it } from 'vitest';
import { dec, type Scaled } from '../../../data/decimal';
import type { StopRow } from './coin-stops';
import { coinAtStops } from '../../base/if-moved';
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

// Catches: a stop that sold the coin told as missing, because the crumb below one step stays listed without it (#23233).
it('a stop that sold is named for as long as none stands, and only once its sale has filled', () => {
  const sold = row({ status: 'fired' });
  expect(ends([sold], '0.006').sold).toEqual({ orders: ['old'], rest: false });
  expect(ends([sold], '2').sold).toEqual({ orders: ['old'], rest: true });
  expect(ends([sold, row({ id: 'new', status: 'armed' })])).not.toHaveProperty('sold');
  for (const other of [row({ status: 'firing' }), row({ status: 'cancelled' }), row(), row({ status: 'fired', kind: 'stop_limit' })])
    expect(ends([other], '0.006')).not.toHaveProperty('sold');
});
