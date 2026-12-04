import { describe, expect, it } from 'vitest';
import type { MarketData, TickerRow } from './deps';
import {
  anyListed,
  displayName,
  entriesFor,
  entryTarget,
  fundingText,
  interestText,
  leverageText,
  topMovers,
  isAnnounced,
  isPaused,
  marketTarget,
  matchesQuery,
  nextSort,
  priceText,
  quotesOf,
  rangePosition,
  spreadRatio,
  spreadText,
  topCards,
  visibleEntries,
  volumeText,
  type FilterState,
} from './select';

const market = (base: string, quote = 'USDT', extra: Partial<MarketData> = {}): MarketData => ({
  symbol: `${base}-${quote}`,
  base,
  quote,
  orderable: true,
  tickSize: '0.01',
  lotSize: '0.0001',
  minAmount: null,
  listedAt: null,
  ...extra,
});
const ticker = (symbol: string, last: string, pct: string | null, volume: string | null, extra: Partial<TickerRow> = {}): TickerRow => ({
  symbol,
  last,
  bid: null,
  ask: null,
  open24h: null,
  high24h: null,
  low24h: null,
  change24h: null,
  changePct24h: pct,
  baseVolume24h: null,
  quoteVolume24h: volume,
  windowStart: null,
  source: 'server',
  ...extra,
});

const markets = [
  market('BTC'),
  market('ETH'),
  market('SOL'),
  market('DOGE'),
  market('BTC', 'USDC'),
  market('SIM', 'USDT', { orderable: false }),
];
const tickers = {
  'BTC-USDT': ticker('BTC-USDT', '67812.40', '0.0275', '9000000'),
  'ETH-USDT': ticker('ETH-USDT', '3200.10', '0.0159', '4000000'),
  'SOL-USDT': ticker('SOL-USDT', '142.55', '-0.0100', null),
  'DOGE-USDT': ticker('DOGE-USDT', '0.12345', '-0.0494', '70000'),
  'BTC-USDC': ticker('BTC-USDC', '67800.00', '0.0270', '1000'),
};
const entries = entriesFor(markets, tickers);
const base: FilterState = { tab: 'spot', chip: 'all', quote: null, query: '', sort: null, favorites: [] };
const symbols = (rows: ReturnType<typeof visibleEntries>) => rows.map((row) => row.market.symbol);

describe('entriesFor', () => {
  it('drops markets that are not orderable', () => {
    expect(entries.map((entry) => entry.market.symbol)).not.toContain('SIM-USDT');
    expect(entries).toHaveLength(5);
  });
});

describe('visibleEntries', () => {
  it('lists the most traded first and keeps markets without volume after, in the service order', () => {
    expect(symbols(visibleEntries(entries, base))).toEqual(['BTC-USDT', 'ETH-USDT', 'DOGE-USDT', 'BTC-USDC', 'SOL-USDT']);
  });
  it('filters by currency', () => {
    expect(symbols(visibleEntries(entries, { ...base, quote: 'USDC' }))).toEqual(['BTC-USDC']);
  });
  it('Gainers shows only markets that are up, biggest first; Losers the biggest fall first', () => {
    expect(symbols(visibleEntries(entries, { ...base, chip: 'gainers' }))).toEqual(['BTC-USDT', 'BTC-USDC', 'ETH-USDT']);
    expect(symbols(visibleEntries(entries, { ...base, chip: 'losers' }))).toEqual(['DOGE-USDT', 'SOL-USDT']);
  });
  it('a market with no change figure is neither a gainer nor a loser', () => {
    const rows = entriesFor([market('NEW')], { 'NEW-USDT': ticker('NEW-USDT', '1', null, null) });
    expect(visibleEntries(rows, { ...base, chip: 'gainers' })).toEqual([]);
    expect(visibleEntries(rows, { ...base, chip: 'losers' })).toEqual([]);
  });
  it('New needs a listing date and shows the newest first', () => {
    const dated = entriesFor(
      [
        market('OLD', 'USDT', { listedAt: '2026-01-01T00:00:00Z' }),
        market('FRESH', 'USDT', { listedAt: '2026-10-01T00:00:00Z' }),
        market('NODATE'),
      ],
      {},
    );
    expect(anyListed(dated)).toBe(true);
    expect(anyListed(entries)).toBe(false);
    expect(symbols(visibleEntries(dated, { ...base, chip: 'new' }))).toEqual(['FRESH-USDT', 'OLD-USDT']);
  });
  it('Favorites shows only starred markets, in the order they were starred', () => {
    const rows = visibleEntries(entries, { ...base, tab: 'favorites', favorites: ['SOL-USDT', 'BTC-USDT', 'GONE-USDT'] });
    expect(symbols(rows)).toEqual(['SOL-USDT', 'BTC-USDT']);
  });
  it('sorts by price and puts unknown values last in either direction', () => {
    const withGap = entriesFor(markets, { ...tickers, 'ETH-USDT': { ...tickers['ETH-USDT'], last: null } });
    expect(symbols(visibleEntries(withGap, { ...base, sort: { key: 'price', dir: 'desc' } }))).toEqual([
      'BTC-USDT',
      'BTC-USDC',
      'SOL-USDT',
      'DOGE-USDT',
      'ETH-USDT',
    ]);
    expect(symbols(visibleEntries(withGap, { ...base, sort: { key: 'price', dir: 'asc' } })).at(-1)).toBe('ETH-USDT');
  });
  it('sorts by name, change and volume', () => {
    expect(symbols(visibleEntries(entries, { ...base, sort: { key: 'name', dir: 'asc' } }))).toEqual([
      'BTC-USDC',
      'BTC-USDT',
      'DOGE-USDT',
      'ETH-USDT',
      'SOL-USDT',
    ]);
    expect(symbols(visibleEntries(entries, { ...base, sort: { key: 'change', dir: 'asc' } }))[0]).toBe('DOGE-USDT');
    expect(symbols(visibleEntries(entries, { ...base, sort: { key: 'volume', dir: 'asc' } }))[0]).toBe('BTC-USDC');
  });
  it('searches by ticker, pair and plain name', () => {
    expect(symbols(visibleEntries(entries, { ...base, query: 'btc' }))).toEqual(['BTC-USDT', 'BTC-USDC']);
    expect(symbols(visibleEntries(entries, { ...base, query: 'eth/usdt' }))).toEqual(['ETH-USDT']);
    expect(symbols(visibleEntries(entries, { ...base, query: 'ethereum' }, (b) => (b === 'ETH' ? 'Ethereum' : null)))).toEqual([
      'ETH-USDT',
    ]);
    expect(visibleEntries(entries, { ...base, query: 'zzz' })).toEqual([]);
  });
});

describe('matchesQuery', () => {
  it('ignores case, spaces and separators', () => {
    expect(matchesQuery(market('BTC'), '  b t c - usdt ', null)).toBe(true);
    expect(matchesQuery(market('BTC'), 'eth', null)).toBe(false);
    expect(matchesQuery(market('BTC'), '', null)).toBe(true);
  });
});

describe('nextSort', () => {
  it('numbers go high to low, then low to high, then back to the default order', () => {
    const first = nextSort(null, 'price');
    expect(first).toEqual({ key: 'price', dir: 'desc' });
    const second = nextSort(first, 'price');
    expect(second).toEqual({ key: 'price', dir: 'asc' });
    expect(nextSort(second, 'price')).toBeNull();
  });
  it('Name goes A to Z first, and another column starts afresh', () => {
    expect(nextSort(null, 'name')).toEqual({ key: 'name', dir: 'asc' });
    expect(nextSort({ key: 'name', dir: 'asc' }, 'change')).toEqual({ key: 'change', dir: 'desc' });
  });
});

describe('topCards', () => {
  it('gives Popular and Top gainers, and leaves New listings out when nothing has a date', () => {
    const cards = topCards(entries);
    expect(cards.map((card) => card.id)).toEqual(['popular', 'gainers']);
    expect(symbols(cards[0]!.entries)).toEqual(['BTC-USDT', 'ETH-USDT', 'DOGE-USDT']);
    expect(symbols(cards[1]!.entries)).toEqual(['BTC-USDT', 'ETH-USDT']); // BTC/USDC is the same coin again
  });
  it('adds New listings when markets carry dates', () => {
    const dated = entriesFor([...markets.slice(0, 4), market('NEW', 'USDT', { listedAt: '2026-10-10T00:00:00Z' })], tickers);
    expect(topCards(dated).map((card) => card.id)).toContain('new');
  });
  it('shows no cards for a short list', () => {
    expect(topCards(entries.slice(0, 3))).toEqual([]);
  });
});

describe('marketTarget', () => {
  const btc = market('BTC');
  it('Pro opens the desk for the pair', () => {
    expect(marketTarget(btc, 'pro', () => false)).toBe('/trade/spot/BTC-USDT');
  });
  it('writes the desk pair with a dash although the service names it with a slash', () => {
    expect(marketTarget(market('BTC', 'USDT', { symbol: 'BTC/USDT' }), 'pro', () => false)).toBe('/trade/spot/BTC-USDT');
  });
  it('Simple opens the coin page once it is live', () => {
    expect(marketTarget(btc, 'simple', () => false)).toBe('/coin/BTC');
  });
  it('Simple opens the Buy card while the coin page is hidden', () => {
    expect(marketTarget(btc, 'simple', (path) => path === '/coin/:asset')).toBe('/trade/buy?asset=BTC');
  });
  it('a signed-out visitor never gets the coin page (it needs a session): Simple opens the public Buy card', () => {
    expect(marketTarget(btc, 'simple', () => false, false)).toBe('/trade/buy?asset=BTC');
    expect(marketTarget(btc, 'simple', () => false, true)).toBe('/coin/BTC');
    expect(marketTarget(btc, 'pro', () => false, false)).toBe('/trade/spot/BTC-USDT');
  });
  it('Simple falls back to the desk while both are hidden', () => {
    expect(marketTarget(btc, 'simple', (path) => path === '/coin/:asset' || path === '/trade/buy')).toBe('/trade/spot/BTC-USDT');
  });
  it('no target while the desk is hidden too (the beta leaves it out), so the row draws its name with no link', () => {
    expect(marketTarget(btc, 'pro', (path) => path === '/trade/spot/BTC-USDT')).toBeNull();
    expect(marketTarget(btc, 'simple', () => true)).toBeNull();
  }); // intafaced issue 13380: the venue's PURR/USDC opened /coin/PURR, which reads only our own book and sent it back to Markets.
  it("the venue's market opens its spot desk in either mode, signed in or out, never the coin page or the Buy card", () => {
    const purr = market('PURR', 'USDC', { symbol: 'PURR-USDC', venue: true });
    for (const mode of ['simple', 'pro'] as const)
      for (const signedIn of [true, false]) expect(marketTarget(purr, mode, () => false, signedIn)).toBe('/trade/spot/PURR-USDC');
    expect(marketTarget(purr, 'simple', (path) => path === '/trade/spot/PURR-USDC')).toBeNull();
  });
});

describe('text helpers', () => {
  it('prices carry the dollar sign on a dollar market and the unit otherwise; unknown is a bare dash', () => {
    expect(priceText(market('BTC'), '67812.4')).toBe('$67,812.40');
    expect(priceText(market('ETH', 'BTC', { tickSize: '0.0001' }), '0.0475')).toBe('0.0475 BTC');
    expect(priceText(market('BTC'), null)).toBe('—');
  });
  it('a hair-thin venue tick still reads as about six significant digits, never finer than the tick', () => {
    const thin = { tickSize: '0.00000001' };
    expect(priceText(market('BTC', 'USDC', thin), '65206.98')).toBe('$65,206.98');
    expect(priceText(market('IFC', 'USDT', thin), '0.9981')).toBe('$0.9981');
    expect(priceText(market('PEPE', 'USDC', thin), '0.00002188')).toBe('$0.00002188');
    expect(priceText(market('ETH', 'USDC', { tickSize: '0.01' }), '2584.031')).toBe('$2,584.03');
  });
  it('volume is compact dollars on a dollar market and a dash when unknown', () => {
    expect(volumeText(market('BTC'), ticker('BTC-USDT', '1', null, '1234567'))).toBe('$1.2M');
    expect(volumeText(market('BTC'), ticker('BTC-USDT', '1', null, null))).toBe('—');
    expect(volumeText(market('BTC'), undefined)).toBe('—');
  });
  it('places the last price between the low and the high', () => {
    expect(rangePosition(ticker('X', '150', null, null, { low24h: '100', high24h: '200' }))).toBe(50);
    expect(rangePosition(ticker('X', '250', null, null, { low24h: '100', high24h: '200' }))).toBe(100);
    expect(rangePosition(ticker('X', '150', null, null, { low24h: '100', high24h: '100' }))).toBeNull();
    expect(rangePosition(ticker('X', '150', null, null))).toBeNull();
  });
  it('lists USDT and USDC first', () => {
    expect(quotesOf([market('A', 'EUR'), market('B', 'USDC'), market('C', 'USDT')])).toEqual(['USDT', 'USDC', 'EUR']);
  });
});

describe('paused markets', () => {
  it('are left out by default and listed, marked paused, when asked for', () => {
    expect(entriesFor(markets, tickers).some((entry) => entry.market.base === 'SIM')).toBe(false);
    const all = entriesFor(markets, tickers, { includePaused: true });
    expect(all.filter(isPaused).map((entry) => entry.market.base)).toEqual(['SIM']);
    expect(all).toHaveLength(markets.length);
  });
});

describe('spread', () => {
  const book = (bid: string | null, ask: string | null) => ticker('BTC-USDT', '100', null, null, { bid, ask });
  it('is exact: (ask - bid) over the midpoint', () => {
    expect(spreadRatio(book('99', '101'))).toBe('0.02');
    expect(spreadText(book('99', '101'))).toBe('2.000%');
    expect(spreadRatio(book('0.000000000000000001', '0.000000000000000003'))).toBe('1');
  });
  it('is zero for a locked book', () => {
    expect(spreadRatio(book('100', '100'))).toBe('0');
  });
  it('is unknown, never zero, when a side is missing, not above zero, or the book is crossed', () => {
    for (const t of [book(null, '101'), book('99', null), book('0', '101'), book('101', '99'), undefined]) {
      expect(spreadRatio(t)).toBeNull();
      expect(spreadText(t)).toBe('—');
    }
  });
});

describe('upcoming and delisting listings (J-cex-spot-14 #1)', () => {
  it('names only an upcoming or a delisting listing as announced; open, halted and plain delisted rows are not', () => {
    expect(isAnnounced(market('NEW', 'USDT', { orderable: false, listing: 'upcoming' }))).toBe(true);
    expect(isAnnounced(market('OLD', 'USDT', { orderable: false, listing: 'delisting', delistsAt: '2026-11-16T00:00:00.000Z' }))).toBe(
      true,
    );
    expect(isAnnounced(market('BTC'))).toBe(false);
    expect(isAnnounced(market('BTC', 'USDT', { listing: 'open' }))).toBe(false);
    expect(isAnnounced(market('HLT', 'USDT', { orderable: false, listing: 'halted' }))).toBe(false);
    expect(isAnnounced(market('GONE', 'USDT', { orderable: false, listing: 'delisted' }))).toBe(false);
  });
  it('shows a tokenized equity, open on the venue, as announced and never tradeable (J-cex-spot-14 #10)', () => {
    expect(isAnnounced(market('XEQ', 'USD', { orderable: false, listing: 'open', assetClass: 'equity' }))).toBe(true);
    expect(isAnnounced(market('BTC', 'USD', { listing: 'open', assetClass: 'crypto' }))).toBe(false);
  });
});

describe('spot and perpetuals in one list (the pick)', () => {
  const perp = (base: string, facts: Partial<{ maxLeverage: string; funding1h: string; openInterest: string }> = {}) => ({
    market: market(base, 'USDC', { symbol: `${base}-PERP` }),
    ticker: undefined,
    perp: { maxLeverage: null, funding1h: null, openInterest: null, ...facts },
  });

  it('reads a perpetual by its contract and a spot market by its pair', () => {
    expect(displayName(perp('BTC'))).toBe('BTC-PERP');
    expect(displayName(entries[0]!)).toBe('BTC/USDT');
  });

  it("shows a perpetual's published facts, and a dash for any it does not publish, never a made-up figure", () => {
    const known = perp('BTC', { maxLeverage: '40', funding1h: '0.000012', openInterest: '2910000000' });
    expect(leverageText(known.perp)).toBe('40x');
    expect(fundingText(known.perp)).toBe('+0.0012%');
    expect(fundingText(perp('DOGE', { funding1h: '-0.000018' }).perp)).toBe('−0.0018%');
    expect(interestText(known.market, known.perp)).toBe('$2.9B');
    const blank = perp('ETH');
    expect(leverageText(blank.perp)).toBeNull();
    expect(fundingText(blank.perp)).toBe('—');
    expect(interestText(blank.market, blank.perp)).toBe('—');
    expect(fundingText(undefined)).toBe('—');
  });

  it('opens a perpetual on the futures desk, and nowhere where the build hides that desk', () => {
    expect(entryTarget(perp('BTC'), 'simple', () => false)).toBe('/trade/futures/BTC-PERP');
    expect(entryTarget(perp('BTC'), 'simple', (path) => path === '/trade/futures')).toBeNull();
    expect(entryTarget(entries[0]!, 'pro', () => false)).toBe('/trade/spot/BTC-USDT');
  });

  it('takes the six biggest 24h moves either way, only from markets with a price and a 24h figure, one per coin and kind', () => {
    const many = entriesFor(
      ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((b) => market(b)),
      {
        'A-USDT': ticker('A-USDT', '1', '0.01', '9'),
        'B-USDT': ticker('B-USDT', '1', '-0.09', '8'),
        'C-USDT': ticker('C-USDT', '1', '0.05', '7'),
        'D-USDT': ticker('D-USDT', '1', '-0.03', '6'),
        'E-USDT': ticker('E-USDT', '1', '0.07', '5'),
        'F-USDT': ticker('F-USDT', '1', '0.02', '4'),
        'G-USDT': ticker('G-USDT', '1', null, '3'),
        'H-USDT': ticker('H-USDT', '1', '0.04', '2'),
      },
    );
    expect(topMovers(many).map((e) => e.market.base)).toEqual(['B', 'E', 'C', 'H', 'D', 'F']);
    const moved = topMovers([...entries, { ...perp('BTC'), ticker: ticker('BTC-PERP', '67000', '0.03', '5') }]);
    expect(moved.map(displayName)).toEqual(['DOGE/USDT', 'BTC-PERP', 'BTC/USDT', 'ETH/USDT', 'SOL/USDT']);
  });
});
