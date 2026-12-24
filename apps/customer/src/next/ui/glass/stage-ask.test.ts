/** What a sentence with a part left out opens. */
import { expect, it } from 'vitest';
import type { Account, Holding, Live, Market, Plug, Position } from '../../plug.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import type { Money, Somebody } from '../../plug/money.ts';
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

// Catches: "send 50 to anna k" offered to Anna, whose name stands in it too, and one of two people picked for whoever types.
it('sends to whom the whole name says, and to nobody when two are called that', () => {
  const people = ['Anna', 'Anna K.', 'Ben', 'ben', '❤️'].map((name, i) =>
    partial<Somebody>({ id: `${i}`, address: `0x${i}`, name, times: 1 }),
  );
  const mine: Plug = { ...plug([]), money: partial<Money>({ people: live(people), ways: live([]), places: live([]) }) };
  const to = (line: string) => formsOf(mine, line).map(({ page }) => (page.k === 'send' ? page.to : page.k))[0];
  expect(['send 50 to anna k', 'send 50 to anna', 'send 50 to ben', 'send 50 to carl'].map(to)).toEqual(['0x1', '0x0', 'people', 'people']);
});

// Catches: "sell half of my btc" selling half of what lay there at the last visit, while what lies there now isn't read yet (#17397);
// both lists have the same type, so nothing else tells them apart.
it('works out no sale from what was there at the last visit', () => {
  const last = partial<Holding>({ asset: 'BTC', where: 'wallet', amount: '2', value: '100' });
  const back: Plug = {
    ...plug([]),
    holdings: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
    seen: { account: live(partial<Account>({})), holdings: live([last]) },
  };
  for (const line of ['sell half of my btc', 'sell all my btc'])
    expect(formsOf(back, line).map((one) => one.title)).toEqual(['Your coins can’t be read right now']);
});
