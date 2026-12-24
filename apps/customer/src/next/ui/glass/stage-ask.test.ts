/** What a sentence with a part left out opens. */
import { expect, it } from 'vitest';
import type { Live, Market, Plug, Position } from '../../plug.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import { formsOf } from './stage-ask.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const market = (id: string): Market =>
  partial<Market>({ id, base: 'BTC', quote: 'USDC', name: 'Bitcoin', kind: 'perp', group: 'crypto', open: true });
const asset = (id: string, main: string): Asset =>
  partial<Asset>({ id, symbol: 'BTC', name: 'Bitcoin', group: 'crypto', main, markets: [main], own: null });
const TWO = [asset('BTC', 'BTC-PERP'), asset('BTC@other', 'other:BTC-PERP')];
const plug = (positions: readonly Position[]): Plug =>
  partial<Plug>({
    mode: 'test',
    markets: live(TWO.map((one) => market(one.main))),
    positions: live(positions),
    holdings: live([]),
    daily: partial<MarketsPart>({
      assets: live(TWO),
      asset: (id) => live(TWO.find((one) => one.id === id || one.main === id) ?? TWO[0]!),
    }),
  });

// Catches: "close half of btc" without any trade asking which of two Bitcoins is meant, where both answers are "you have none" (#17317).
it('asks which one is meant only where there is something to choose between', () => {
  const none = formsOf(plug([]), 'close half of btc');
  expect(none.map((one) => [one.title, one.which])).toEqual([['You have no open trade in Bitcoin', undefined]]);

  const trade = (id: string) =>
    partial<Position>({ market: id, side: 'long', leverage: '2', value: '100', profit: '1', size: '1', guardsRead: 'known' });
  const other = formsOf(plug([trade('other:BTC-PERP')]), 'close half of btc');
  expect(other.map((one) => one.page)).toEqual([
    { k: 'sure', draft: { do: 'close', market: 'other:BTC-PERP', share: '1', kind: 'market' } },
    { k: 'sure', draft: { do: 'close', market: 'other:BTC-PERP', share: '0.5', kind: 'market' } },
  ]);
  expect(formsOf(plug([trade('BTC-PERP'), trade('other:BTC-PERP')]), 'close half of btc').every((one) => one.which)).toBe(true);
});
