import { describe, expect, it } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import type { QuoteRow } from './quotes/desk-quotes-state';
import { pressSort, sortRowsBy, type SortState } from '@intafaced/ui/lit/templates';
import { sortableOf } from '../../venue/table-view';
import type { TickerRow } from '../../../../data';
import {
  busiestFirst,
  dailyFigures,
  DESK_ROW_KEYS,
  deskPathOf,
  FAVOURITES_LIST,
  GAINERS_LIST,
  heldInPlace,
  heldMarkets,
  isVenueList,
  listOfTab,
  marketHits,
  marketsToCompare,
  LOSERS_LIST,
  moversOf,
  PERPS_LIST,
  SPOT_LIST,
  readRecent,
  rememberRecent,
  rowOf,
  rowsOf,
  searchGroups,
  moversOpening,
  tabOf,
  type DeskRow,
} from './markets-logic';

const quote = (symbol: string, last: string | null, price24hAgo: string | null = null): QuoteRow => ({
  symbol,
  last,
  price24hAgo,
  bid: null,
  bidSize: null,
  ask: null,
  askSize: null,
  halted: null,
  live: false,
});

const day = (rows: Record<string, { last?: string; change24h?: string; changePct24h: string | null }>) =>
  Object.fromEntries(Object.entries(rows).map(([symbol, row]) => [symbol, { symbol, ...row } as TickerRow]));

const sortDeskRows = (rows: readonly DeskRow[], sort: SortState | null) => sortRowsBy(rows, sortableOf(DESK_ROW_KEYS), sort ? [sort] : []);

function market(symbol: string, kind: 'perpetual' | 'spot', fig: { mark?: string; rate?: string; oi?: string } = {}): VenueMarket {
  return {
    symbol,
    kind,
    baseAsset: symbol.split('-')[0]!,
    mark: fig.mark === undefined ? { known: false } : { known: true, value: fig.mark },
    funding:
      fig.rate === undefined
        ? { known: false }
        : { known: true, value: { rate: fig.rate, intervalSeconds: 3600, nextFundingAt: '2026-12-01T09:00:00Z' } },
    openInterest: fig.oi === undefined ? { known: false } : { known: true, value: { size: fig.oi, capSize: null } },
  } as VenueMarket;
}

const LISTING = [
  market('BTC-PERP', 'perpetual', { mark: '97000.5', rate: '0.0000125', oi: '10' }),
  market('ETH-PERP', 'perpetual', { mark: '3100', rate: '-0.00002', oi: '1000' }),
  market('SOL-PERP', 'perpetual', { mark: '150' }),
  market('PURR-USDC', 'spot', { mark: '0.2', oi: '1' }),
];

describe('rows', () => {
  it('reads each figure from the venue, exact, and a missing one as unknown', () => {
    const btc = rowOf('BTC-PERP', LISTING);
    expect(btc).toMatchObject({ id: 'BTC-PERP', symbol: 'BTC', price: '97,000.5', mark: '97000.5', kind: 'perpetual' });
    expect(btc.fundingPct).toBe('0.00125');
    expect(rowOf('ETH-PERP', LISTING).fundingPct).toBe('-0.002');
    expect(btc.openInterest).toBe('970005');
    expect(rowOf('SOL-PERP', LISTING)).toMatchObject({ fundingPct: null, openInterest: null });
    expect(btc).toMatchObject({ dayChange: null, dayChangePct: null, dayVolume: null });
    expect(rowOf('PURR-USDC', LISTING).kind).toBe('spot');
  });

  it('prices a spot pair, which has no mark, at its last price (#13386, #14439)', () => {
    const read = quote('PURR-USDC', '4.5795', '4.5342');
    expect(rowOf('PURR-USDC', [market('PURR-USDC', 'spot')], {}, read)).toMatchObject({ price: '4.5795', mark: '4.5795' });
    expect(rowOf('BTC-PERP', LISTING, {}, { ...read, symbol: 'BTC-PERP' }).mark).toBe('97000.5');
  });

  // Catches: the list working out its own 24h move from the live trade while the strip shows the day's, so one market reads −0.71 %
  // and −0.59 % on one screen; both are valid decimals, and each part's own test feeds it only its own source.
  it('takes the 24h move from the one day read every part of the desk shares, never from the live trade beside it', () => {
    const tickers = day({ 'BTC-PERP': { change24h: '-571.5', changePct24h: '-0.005857' } });
    const row = rowOf('BTC-PERP', LISTING, tickers, quote('BTC-PERP', '96900', '97572'));
    expect(row).toMatchObject({ dayChange: '-571.5', dayChangePct: '-0.005857' });
    expect(rowOf('BTC-PERP', LISTING, {}, quote('BTC-PERP', '96900', '97572'))).toMatchObject({ dayChange: null, dayChangePct: null });
  });

  it('keeps a saved symbol the venue no longer lists, unlisted, with no figure', () => {
    expect(rowOf('BTC/USDT', LISTING)).toMatchObject({ kind: 'unlisted', market: null, price: null, mark: null, symbol: 'BTC/USDT' });
  });

  it('sorts by the exact figure, an unknown last in both directions, and by nothing in the list’s own order', () => {
    const rows = rowsOf(['SOL-PERP', 'BTC-PERP', 'ETH-PERP'], LISTING);
    expect(sortDeskRows(rows, null).map((r) => r.id)).toEqual(['SOL-PERP', 'BTC-PERP', 'ETH-PERP']);
    expect(sortDeskRows(rows, { columnId: 'funding', direction: 'desc' }).map((r) => r.id)).toEqual(['BTC-PERP', 'ETH-PERP', 'SOL-PERP']);
    expect(sortDeskRows(rows, { columnId: 'funding', direction: 'asc' }).map((r) => r.id)).toEqual(['ETH-PERP', 'BTC-PERP', 'SOL-PERP']);
    expect(sortDeskRows(rows, { columnId: 'price', direction: 'asc' }).map((r) => r.id)).toEqual(['SOL-PERP', 'ETH-PERP', 'BTC-PERP']);
    expect(sortDeskRows(rows, { columnId: 'openInterest', direction: 'asc' }).map((r) => r.id)).toEqual([
      'BTC-PERP',
      'ETH-PERP',
      'SOL-PERP',
    ]);
    expect(sortDeskRows(rows, { columnId: 'market', direction: 'desc' }).map((r) => r.id)).toEqual(['SOL-PERP', 'ETH-PERP', 'BTC-PERP']);
  });
});

describe('busiest first', () => {
  const traded = (volumes: Record<string, string | null>) =>
    Object.fromEntries(Object.entries(volumes).map(([symbol, quoteVolume24h]) => [symbol, { symbol, quoteVolume24h } as TickerRow]));

  // Catches: a market nobody trades taking a chart's place, or the order of the venue's list passing for its volume.
  it('ranks markets by the day’s volume and leaves out any with none, however long the figures are', () => {
    const volumes = { 'BTC-PERP': '900719925474099267.25', 'ETH-PERP': '0', 'SOL-PERP': '900719925474099267.5', 'PURR-USDC': null };
    expect(busiestFirst(LISTING, traded(volumes))).toEqual(['SOL-PERP', 'BTC-PERP']);
    expect(busiestFirst(LISTING, traded({ 'BTC-PERP': '0', 'ETH-PERP': '0' }))).toEqual([]);
  });

  // Catches: volumes that could not be read being taken for markets without a trade.
  it('without volumes it ranks by the money held open, and without that it keeps the venue’s order', () => {
    expect(busiestFirst(LISTING, traded({ 'BTC-PERP': null }))).toEqual(['ETH-PERP', 'BTC-PERP', 'PURR-USDC']);
    const unread = [market('BTC-PERP', 'perpetual'), market('ETH-PERP', 'perpetual', { mark: '3100' }), market('SOL-PERP', 'perpetual')];
    expect(busiestFirst(unread)).toEqual(['BTC-PERP', 'ETH-PERP', 'SOL-PERP']);
  });
});

describe('the tabs', () => {
  const MOVES = day({
    'BTC-PERP': { changePct24h: '0.0125' },
    'ETH-PERP': { changePct24h: '-0.04' },
    'SOL-PERP': { changePct24h: '0.31' },
    'PURR-USDC': { changePct24h: '0' },
  });
  const rows = rowsOf(['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'PURR-USDC'], LISTING, MOVES);
  const ids = (list: { id: string }[]) => list.map((r) => r.id);

  it('Gainers holds the risers only, biggest rise first; Losers the fallers, biggest fall first; unmoved in neither', () => {
    expect(ids(sortDeskRows(moversOf(rows, 'gainers'), moversOpening('gainers')))).toEqual(['SOL-PERP', 'BTC-PERP']);
    expect(ids(sortDeskRows(moversOf(rows, 'losers'), moversOpening('losers')))).toEqual(['ETH-PERP']);
  });

  it('a change the venue publishes none of, or that is not a decimal, is in neither list', () => {
    const unread = rowsOf(
      ['BTC-PERP', 'ETH-PERP'],
      LISTING,
      day({ 'BTC-PERP': { changePct24h: null }, 'ETH-PERP': { changePct24h: 'n/a' } }),
    );
    expect(moversOf(unread, 'gainers')).toEqual([]);
    expect(moversOf(unread, 'losers')).toEqual([]);
  });

  it('a header the person presses sorts the movers instead', () => {
    expect(ids(sortDeskRows(moversOf(rows, 'gainers'), { columnId: 'market', direction: 'asc' }))).toEqual(['BTC-PERP', 'SOL-PERP']);
  });

  it('each tab has its own list, kept with the layout; Favourites opens the person’s first list, or an empty one', () => {
    expect([PERPS_LIST, GAINERS_LIST, LOSERS_LIST, FAVOURITES_LIST, 'mine'].map(tabOf)).toEqual([
      'all',
      'gainers',
      'losers',
      'favourites',
      'favourites',
    ]);
    expect(listOfTab('all', 'mine')).toBe(PERPS_LIST);
    expect(listOfTab('gainers', 'mine')).toBe(GAINERS_LIST);
    expect(listOfTab('losers', null)).toBe(LOSERS_LIST);
    expect(listOfTab('favourites', 'mine')).toBe('mine');
    expect(listOfTab('favourites', null)).toBe(FAVOURITES_LIST);
  });

  it('on the spot desk, All is the spot list and keeps its tab', () => {
    expect(tabOf(SPOT_LIST)).toBe('all');
    expect(listOfTab('all', 'mine', SPOT_LIST)).toBe(SPOT_LIST);
    expect(listOfTab('gainers', 'mine', SPOT_LIST)).toBe(GAINERS_LIST);
  });
});

describe('the sort', () => {
  it('ranks open interest by value: fewer bitcoin, worth more, above more ether', () => {
    const listing = [
      market('ETH-PERP', 'perpetual', { mark: '3000', oi: '612345.8' }),
      market('BTC-PERP', 'perpetual', { mark: '97000', oi: '28412.53' }),
    ];
    const rows = rowsOf(['ETH-PERP', 'BTC-PERP'], listing);
    expect(sortDeskRows(rows, { columnId: 'openInterest', direction: 'desc' }).map((r) => r.id)).toEqual(['BTC-PERP', 'ETH-PERP']);
  });

  it('goes first way, other way, then the list’s own order; another column starts again', () => {
    const [down, up] = [
      { columnId: 'price', direction: 'desc' as const },
      { columnId: 'price', direction: 'asc' as const },
    ];
    expect(pressSort([], { columnId: 'price', type: DESK_ROW_KEYS.price!.type })).toEqual([down]);
    expect(pressSort([down], { columnId: 'price', type: DESK_ROW_KEYS.price!.type })).toEqual([up]);
    expect(pressSort([up], { columnId: 'price', type: DESK_ROW_KEYS.price!.type })).toEqual([]);
    const name = { columnId: 'market', direction: 'asc' as const };
    expect(pressSort([up], { columnId: 'market', type: DESK_ROW_KEYS.market!.type })).toEqual([name]);
    expect(pressSort([{ ...name, direction: 'desc' }], { columnId: 'market', type: DESK_ROW_KEYS.market!.type })).toEqual([]);
  });
});

describe('daily candles', () => {
  const day = (openAt: string, low: string, high: string, close: string, baseVolume: string) => ({
    openAt: `${openAt}T00:00:00Z`,
    openPrice: close,
    highPrice: high,
    lowPrice: low,
    closePrice: close,
    baseVolume,
  });

  it('averages whole days by value, a day with no trade as none, and takes the range from every candle', () => {
    const candles = [
      day('2026-11-30', '90', '110', '100', '3'),
      day('2026-12-02', '80', '120', '100', '6'),
      day('2026-12-03', '70', '95', '90', '1000'),
    ];
    expect(dailyFigures(candles, '2026-12-03T09:00:00Z')).toEqual({ averageVolume: '300', low: '70', high: '120' });
  });

  it('counts only the last 30 whole days', () => {
    const candles = [day('2026-01-01', '1', '2', '1', '9000000'), day('2026-12-02', '1', '2', '1', '30')];
    expect(dailyFigures(candles, '2026-12-03T09:00:00Z').averageVolume).toBe('1');
  });

  it('has no average on a market’s first day, and nothing with no candle', () => {
    expect(dailyFigures([day('2026-12-03', '1', '2', '1', '5')], '2026-12-03T09:00:00Z')).toEqual({
      averageVolume: null,
      low: '1',
      high: '2',
    });
    expect(dailyFigures([], '2026-12-03T09:00:00Z')).toEqual({ averageVolume: null, low: null, high: null });
  });
});

describe('search', () => {
  it('shows the recent picks, then the most open interest by value; a market with none is left out', () => {
    const g = searchGroups(LISTING, '', 'all', ['SOL-PERP', 'GONE-PERP', 'BTC-PERP']);
    expect(g.recent.map((h) => h.symbol)).toEqual(['SOL-PERP', 'BTC-PERP']);
    expect(g.popular.map((h) => h.symbol)).toEqual(['ETH-PERP', 'BTC-PERP', 'PURR-USDC']);
    expect(g.matches).toEqual([]);
  });

  it('keeps perpetuals or spot pairs only, in every group', () => {
    expect(searchGroups(LISTING, '', 'spot', ['BTC-PERP']).popular.map((h) => h.symbol)).toEqual(['PURR-USDC']);
    expect(searchGroups(LISTING, '', 'spot', ['BTC-PERP']).recent).toEqual([]);
    expect(searchGroups(LISTING, '', 'perpetual', []).popular.map((h) => h.kind)).toEqual(['perpetual', 'perpetual']);
  });

  it('with a query, lists every market whose symbol or base holds it, any case, and nothing else', () => {
    expect(searchGroups(LISTING, ' eth ', 'all', ['BTC-PERP'])).toEqual({
      recent: [],
      popular: [],
      matches: [{ symbol: 'ETH-PERP', base: 'ETH', kind: 'perpetual', name: 'Ethereum' }],
    });
    expect(searchGroups(LISTING, 'usdc', 'perpetual', []).matches).toEqual([]);
    expect(searchGroups(LISTING, 'zzz', 'all', []).matches).toEqual([]);
  });

  it('lists the closest match first, with or without a deployer’s prefix, and finds a coin by its plain name', () => {
    const listing = [market('BTC-PERP', 'perpetual'), market('POPCAT-PERP', 'perpetual'), market('OP-PERP', 'perpetual')];
    listing.push(market('PAXGOLD-PERP', 'perpetual'), market('xyz:GOLD-PERP', 'perpetual'), market('OPEN-USDC', 'spot'));
    const found = (query: string) =>
      searchGroups(listing, query, 'all', [], { nameOf: (base) => (base === 'BTC' ? 'Bitcoin' : null) }).matches.map((h) => h.symbol);
    expect(found('op')).toEqual(['OP-PERP', 'OPEN-USDC', 'POPCAT-PERP']);
    expect(found('gold')).toEqual(['xyz:GOLD-PERP', 'PAXGOLD-PERP']);
    expect(found('Bitcoin')).toEqual(['BTC-PERP']);
  });
});

describe('recent picks', () => {
  const store = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  };

  it('puts the newest first, once, and keeps five', () => {
    const s = store();
    for (const symbol of ['A-PERP', 'B-PERP', 'C-PERP', 'D-PERP', 'E-PERP', 'F-PERP', 'C-PERP']) rememberRecent(symbol, s);
    expect(readRecent(s)).toEqual(['C-PERP', 'F-PERP', 'E-PERP', 'D-PERP', 'B-PERP']);
  });

  it('reads a blocked, empty or broken store as none', () => {
    expect(readRecent(null)).toEqual([]);
    expect(readRecent({ getItem: () => '{not json' })).toEqual([]);
    expect(readRecent({ getItem: () => '{"a":1}' })).toEqual([]);
    expect(
      readRecent({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toEqual([]);
    expect(
      rememberRecent('A-PERP', {
        getItem: () => null,
        setItem: () => {
          throw new Error('full');
        },
      }),
    ).toEqual(['A-PERP']);
  });
});

describe('the desk a market opens on (#12915)', () => {
  it('a perpetual on the futures desk, a spot pair on its spot desk', () => {
    expect(deskPathOf('perpetual', 'BTC-PERP')).toBe('/trade/futures/BTC-PERP');
    expect(deskPathOf('spot', 'PURR/USDC')).toBe('/trade/spot/PURR%2FUSDC');
  });
  it('each desk kind has its own venue list, and neither is a person’s watchlist', () => {
    expect(isVenueList(PERPS_LIST)).toBe(true);
    expect(isVenueList(SPOT_LIST)).toBe(true);
    expect(isVenueList('my-list')).toBe(false);
  });
});

describe('finding any market in a few keys', () => {
  const pair = (symbol: string, kind: 'perpetual' | 'spot') => ({ ...market(symbol, kind), quoteAsset: 'USDC' });
  const VENUE = [
    pair('ETHFI-PERP', 'perpetual'),
    pair('ETH-USDC', 'spot'),
    pair('ETH-PERP', 'perpetual'),
    pair('BTC-PERP', 'perpetual'),
    pair('SOL-PERP', 'perpetual'),
    pair('kPEPE-PERP', 'perpetual'),
  ];
  const find = (query: string, more: Partial<Parameters<typeof marketHits>[1]> = {}) => {
    const { matches, nearest } = marketHits(VENUE, { query, filter: 'all', recent: [], desk: 'perpetual', ...more });
    return [nearest ? 'nearest' : 'exact', ...matches.map((hit) => hit.symbol)];
  };

  // Catches: a search for a coin's name or a pair without its dash that finds nothing, or a spot search that opens the perpetual market.
  it('reads a name, a ticker, a pair without its dash, and a kind after the name', () => {
    expect(find('bitcoin')).toEqual(['exact', 'BTC-PERP']);
    expect(find('pepe')).toEqual(['exact', 'kPEPE-PERP']);
    expect(find('ethusdc')[1]).toBe('ETH-USDC');
    expect(find('eth spot')).toEqual(['exact', 'ETH-USDC']);
    expect(find('eth')).toEqual(['exact', 'ETH-PERP', 'ETH-USDC', 'ETHFI-PERP']);
  });

  // Catches: the busiest of several markets with one name listed under a dead one; the venue's own order is by listing date.
  it('several markets with the name asked for come busiest first', () => {
    const korea = (symbol: string) => ({ ...pair(symbol, 'perpetual'), names: { display: null, words: ['korea'] } });
    const listing = [korea('xyz:KR200-PERP'), korea('xyz:EWY-PERP'), ...VENUE];
    const found = marketHits(listing, {
      query: 'korea',
      filter: 'all',
      recent: [],
      busiest: ['BTC-PERP', 'xyz:EWY-PERP', 'xyz:KR200-PERP'],
    });
    expect(found.matches.map(({ symbol, name }) => [symbol, name])).toEqual([
      ['xyz:EWY-PERP', null],
      ['xyz:KR200-PERP', 'Korea 200'],
    ]);
  });

  // Catches: a name the computer's search learns moving or renaming the phone's rows, since one function finds for both.
  it('on the phone a newer name only adds markets under the ones it always listed, with nothing beside them', () => {
    const listing = [
      pair('PAXGOLD-PERP', 'perpetual'),
      { ...pair('xyz:GLD-PERP', 'perpetual'), names: { display: null, words: ['gold'] } },
      pair('xyz:GOLD-PERP', 'perpetual'),
    ];
    const found = (phone: boolean) =>
      marketHits(listing, { query: 'gold', filter: 'all', recent: [], phone }).matches.map(({ symbol, name }) => [symbol, name]);
    expect(found(true)).toEqual([
      ['xyz:GOLD-PERP', null],
      ['PAXGOLD-PERP', null],
      ['xyz:GLD-PERP', null],
    ]);
    expect(found(false)).toEqual([
      ['xyz:GOLD-PERP', null],
      ['xyz:GLD-PERP', 'Gold'],
      ['PAXGOLD-PERP', null],
    ]);
  });

  // Catches: the chart comparing a market nobody asked for after a slip, or losing one the desk's own list doesn't hold.
  it('a market to compare is found by its name among the ones still free, and a slip finds none', () => {
    const free = ['ETH-PERP', 'SOL-PERP', 'NEW-PERP'].map((symbol) => ({ symbol }));
    const compare = (typed: string) => marketsToCompare(free, typed, VENUE).map(({ symbol, name }) => [symbol, name]);
    expect(compare('solana')).toEqual([['SOL-PERP', 'Solana']]);
    expect(compare('new')).toEqual([['NEW-PERP', null]]);
    expect(compare('bitcoin')).toEqual([]);
    expect(compare('solona')).toEqual([]);
    expect(compare('').map(([symbol]) => symbol)).toEqual(['ETH-PERP', 'SOL-PERP', 'NEW-PERP']);
  });

  // Catches: a guess at a misspelled market shown as an exact find, so a trader opens and trades another coin.
  it('forgives a slip only when nothing is spelled that way, and says so', () => {
    expect(find('bct')).toEqual(['nearest', 'BTC-PERP']);
    expect(find('solona')).toEqual(['nearest', 'SOL-PERP']);
    expect(find('zzzz')).toEqual(['exact']);
  });

  // Catches: a market a trader holds listed twice, or after markets they have never opened; every row is a valid market.
  it('puts a held market, then a recent one, before the rest of the same match', () => {
    expect(find('eth', { held: ['ETH-USDC'] }).slice(1, 3)).toEqual(['ETH-USDC', 'ETH-PERP']);
    const { held, recent, matches } = marketHits(VENUE, { query: '', filter: 'all', recent: ['SOL-PERP', 'BTC-PERP'], held: ['BTC-PERP'] });
    expect([held, recent].map((group) => group.map((hit) => hit.symbol))).toEqual([['BTC-PERP'], ['SOL-PERP']]);
    expect(matches.map((hit) => hit.symbol)).not.toContain('BTC-PERP');
  });

  // Catches: a position closed long ago, or an empty balance, listed as held; both arrive from the venue as well-formed rows of size zero.
  it('a closed position or an empty balance is not held', () => {
    const positions = [
      { symbol: 'BTC-PERP', size: '-0.5' },
      { symbol: 'SOL-PERP', size: '0.0' },
    ];
    expect(heldMarkets(VENUE, { positions, balances: [{ asset: 'ETH', total: '0' }] })).toEqual(['BTC-PERP']);
    expect(heldMarkets(VENUE, { positions: [], balances: [{ asset: 'ETH', total: '1' }] })).toEqual(['ETH-USDC']);
  });
});

describe('rows and figures that stay calm', () => {
  // Catches: rows that trade places under the pointer, so a click opens another market than the one read.
  it('rows keep their places while held; once a market joins or leaves, the list is drawn as sorted', () => {
    const rows = ['c', 'a', 'b'].map((id) => ({ id }));
    expect(heldInPlace(rows, ['a', 'b', 'c']).map((row) => row.id)).toEqual(['a', 'b', 'c']);
    expect(heldInPlace(rows, ['a', 'b'])).toEqual(rows);
    expect(heldInPlace(rows, null)).toEqual(rows);
  });
});
