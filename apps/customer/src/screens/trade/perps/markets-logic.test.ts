// The perp desk's markets column without React: rows from the venue's own figures, exact sorting with unknowns last, the
// search's Recent and Popular groups and its filters, and the recent picks kept in this browser.
import { describe, expect, it } from 'vitest';
import type { VenueMarket } from '../../../features/trade/venue-api';
import type { QuoteRow } from './quotes/desk-quotes-state';
import { pressSort, sortRowsBy, type SortState } from '@intafaced/ui/lit/templates';
import { sortableOf } from '../../../features/trade/venue/table-view';
import {
  dailyFigures,
  DESK_ROW_KEYS,
  deskPathOf,
  FAVOURITES_LIST,
  GAINERS_LIST,
  isVenueList,
  listOfTab,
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

/** A desk-contract quote row: the last price and the price 24 hours ago given, every other figure unknown. */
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

/** The list's rows in one sort, through the desk tables' one pipe. */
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
  market('BTC-PERP', 'perpetual', { mark: '97000.5', rate: '0.0000125', oi: '10' }), // 970,005
  market('ETH-PERP', 'perpetual', { mark: '3100', rate: '-0.00002', oi: '1000' }), // 3,100,000
  market('SOL-PERP', 'perpetual', { mark: '150' }), // no open interest: never ranked
  market('PURR-USDC', 'spot', { mark: '0.2', oi: '1' }), // 0.2
];

describe('rows', () => {
  it('reads each figure from the venue, exact, and a missing one as unknown', () => {
    const btc = rowOf('BTC-PERP', LISTING);
    expect(btc).toMatchObject({ id: 'BTC-PERP', symbol: 'BTC', price: '97,000.5', mark: '97000.5', kind: 'perpetual' });
    // 0.0000125 per interval is 0.00125%: scaled bigint, no float.
    expect(btc.fundingPct).toBe('0.00125');
    expect(rowOf('ETH-PERP', LISTING).fundingPct).toBe('-0.002');
    // Open interest by value: 10 BTC at 97,000.5.
    expect(btc.openInterest).toBe('970005');
    expect(rowOf('SOL-PERP', LISTING)).toMatchObject({ fundingPct: null, openInterest: null });
    expect(btc).toMatchObject({ dayChange: null, dayChangePct: null, dayVolume: null });
    expect(rowOf('PURR-USDC', LISTING).kind).toBe('spot');
  });

  it('prices a spot pair, which has no mark, at its last price, with its 24h move from the price 24 hours ago (#13386, #14439)', () => {
    const read = quote('PURR-USDC', '4.5795', '4.5342');
    expect(rowOf('PURR-USDC', [market('PURR-USDC', 'spot')], {}, read)).toMatchObject({
      price: '4.5795',
      mark: '4.5795',
      dayChange: '0.0453',
      dayChangePct: '0.009990737064972873',
    });
    // A market with a mark keeps it.
    expect(rowOf('BTC-PERP', LISTING, {}, { ...read, symbol: 'BTC-PERP' }).mark).toBe('97000.5');
    // With no price 24 hours ago, no move.
    expect(rowOf('PURR-USDC', [market('PURR-USDC', 'spot')], {}, quote('PURR-USDC', '4.5795'))).toMatchObject({
      dayChange: null,
      dayChangePct: null,
    });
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

describe('the tabs', () => {
  // Each move over a price 24 hours ago of 100: +1.25%, -4%, +31%, unmoved.
  const QUOTES = [
    quote('BTC-PERP', '101.25', '100'),
    quote('ETH-PERP', '96', '100'),
    quote('SOL-PERP', '131', '100'),
    quote('PURR-USDC', '100', '100'),
  ];
  const rows = rowsOf(['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'PURR-USDC'], LISTING, {}, QUOTES);
  const ids = (list: { id: string }[]) => list.map((r) => r.id);

  it('Gainers holds the risers only, biggest rise first; Losers the fallers, biggest fall first; unmoved in neither', () => {
    expect(ids(sortDeskRows(moversOf(rows, 'gainers'), moversOpening('gainers')))).toEqual(['SOL-PERP', 'BTC-PERP']);
    expect(ids(sortDeskRows(moversOf(rows, 'losers'), moversOpening('losers')))).toEqual(['ETH-PERP']);
  });

  it('a change the venue publishes none of, or that is not a decimal, is in neither list', () => {
    const unread = rowsOf(['BTC-PERP', 'ETH-PERP'], LISTING, {}, [quote('BTC-PERP', '101', null), quote('ETH-PERP', 'n/a', '100')]);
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
      day('2026-11-30', '90', '110', '100', '3'), // 300
      // 1 December: no trade, no candle.
      day('2026-12-02', '80', '120', '100', '6'), // 600
      day('2026-12-03', '70', '95', '90', '1000'), // still running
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
      matches: [{ symbol: 'ETH-PERP', base: 'ETH', kind: 'perpetual' }],
    });
    expect(searchGroups(LISTING, 'usdc', 'perpetual', []).matches).toEqual([]);
    expect(searchGroups(LISTING, 'zzz', 'all', []).matches).toEqual([]);
  });

  it('lists the closest match first, with or without a deployer’s prefix, and finds a coin by its plain name', () => {
    const listing = [market('BTC-PERP', 'perpetual'), market('POPCAT-PERP', 'perpetual'), market('OP-PERP', 'perpetual')];
    listing.push(market('PAXGOLD-PERP', 'perpetual'), market('xyz:GOLD-PERP', 'perpetual'), market('OPEN-USDC', 'spot'));
    const found = (query: string) =>
      searchGroups(listing, query, 'all', [], (base) => (base === 'BTC' ? 'Bitcoin' : null)).matches.map((h) => h.symbol);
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
