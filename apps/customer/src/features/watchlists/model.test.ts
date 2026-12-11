import { describe, expect, it } from 'vitest';
import type { WatchlistsValue } from '@intafaced/contracts/watchlists-preferences';
import type { MarketRow } from '../../data';
import { addSymbol, createList, listedSymbol, moveSymbol, renameList, symbolsOf } from './model';

const market = (symbol: string): MarketRow => {
  const [base, quote] = symbol.split('/');
  return {
    symbol,
    base: base!,
    quote: quote!,
    orderable: true,
    tickSize: '0.01',
    lotSize: '0.00001',
    minAmount: '0.00001',
    listedAt: null,
  };
};
const listing = [market('BTC/USDT'), market('ETH/USDT'), market('BTC/USDC'), market('IFC/USDT')];

describe('watchlist lists', () => {


  it('renames a list, trimmed, keeping its id and its rows', () => {
    let lists: WatchlistsValue = addSymbol(createList(createList([], 'Majors'), 'Alts'), 'majors', 'main', 'BTC/USDT');
    lists = renameList(lists, 'majors', '  Core  ');
    expect(lists.map((list) => [list.id, list.name])).toEqual([
      ['majors', 'Core'],
      ['alts', 'Alts'],
    ]);
    expect(symbolsOf(lists[0]!)).toEqual(['BTC/USDT']);
  });

});


describe('search and the listing', () => {


  it('names a listed venue market from its symbol typed in any case (#12017)', () => {
    const venues = [...listing, market('BTC-PERP'), market('xyz:TSLA-PERP')];
    expect(listedSymbol(venues, 'BTC-PERP')?.symbol).toBe('BTC-PERP');
    expect(listedSymbol(venues, 'btc-perp')?.symbol).toBe('BTC-PERP');
    expect(listedSymbol(venues, 'XYZ:tsla-perp')?.symbol).toBe('xyz:TSLA-PERP');
    expect(listedSymbol(venues, 'btc-usdt')?.symbol).toBe('BTC/USDT');
    expect(listedSymbol(venues, 'eth-perp')).toBeUndefined();
  });
});



describe('moving a symbol', () => {
  const section = (id: string, symbols: string[]) => ({ id, title: id, collapsed: false, symbols });
  const lists: WatchlistsValue = [{ id: 'mine', name: 'Mine', flag: null, sections: [section('a', ['A', 'B']), section('b', ['C'])] }];
  const order = (value: WatchlistsValue) => value[0]!.sections.map((one) => one.symbols);

  it('trades places with its neighbour, across a section’s edge too, and stops at the ends', () => {
    expect(order(moveSymbol(lists, 'mine', 'B', -1))).toEqual([['B', 'A'], ['C']]);
    expect(order(moveSymbol(lists, 'mine', 'B', 1))).toEqual([['A', 'C'], ['B']]);
    expect(order(moveSymbol(lists, 'mine', 'A', -1))).toEqual([['A', 'B'], ['C']]);
    expect(order(moveSymbol(lists, 'mine', 'C', 1))).toEqual([['A', 'B'], ['C']]);
    expect(order(moveSymbol(lists, 'mine', 'GONE', 1))).toEqual([['A', 'B'], ['C']]);
  });
});
