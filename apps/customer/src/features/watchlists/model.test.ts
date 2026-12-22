import { describe, expect, it } from 'vitest';
import type { WatchlistsValue } from '@intafaced/contracts/watchlists-preferences';
import type { MarketRow } from '../../data';
import { addSymbol, createList, listedSymbol, renameList, symbolsOf } from './model';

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
