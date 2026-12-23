import { describe, expect, it } from 'vitest';
import { num } from '../../../../data/figures';
import type { MarketData, TickerRow } from './deps';
import {
  coinTarget,
  entriesFor,
  fundingText,
  interestText,
  leverageText,
  volumeText,
  isAnnounced,
  isPaused,
  marketTarget,
  spreadRatio,
  spreadText,
  visibleEntries,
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

describe("the favourites Home's watchlist held, now in the markets list Home's All markets opens (#12748; project-state decision PR #4839)", () => {
  // Catches: a starred perpetual dropped from Favourites, as when the list was cut to spot markets. Both are valid entries, so types and lint miss it.
  it('keeps a favourite perpetual on the watchlist', () => {
    const perp = { maxLeverage: '25', funding1h: null, openInterest: null };
    const entries = [
      ...entriesFor([market('PURR', 'USDC')], undefined),
      ...['BTC', 'ETH'].map((base) => ({ market: market(base, 'PERP'), ticker: undefined, perp })),
    ];
    const shown = visibleEntries(entries, { tab: 'favorites', chip: 'all', quote: null, query: '', sort: null, favorites: ['ETH-PERP'] });
    expect(shown.map((entry) => entry.market.symbol)).toEqual(['ETH-PERP']);
  });
});

describe('marketTarget', () => {
  const btc = market('BTC');
  it('no target while the desk is hidden too (the beta leaves it out), so the row draws its name with no link', () => {
    expect(marketTarget(btc, 'pro', (path) => path === '/trade/spot/BTC-USDT')).toBeNull();
    expect(marketTarget(btc, 'simple', () => true)).toBeNull();
  });
  // Catches: Trade's simple list sending a coin the simple buy can trade to the desk, or a desk-only pair to a coin page with no Buy.
  it("the venue's USDC market opens its coin page signed in and the Buy card signed out; pro mode and other pairs open the desk", () => {
    const purr = market('PURR', 'USDC', { symbol: 'PURR-USDC', venue: true });
    expect(marketTarget(purr, 'simple', () => false, true)).toBe('/coin/PURR?quote=USDC');
    expect(marketTarget(purr, 'simple', () => false, false)).toBe('/trade/buy?asset=PURR');
    expect(marketTarget(purr, 'pro', () => false, true)).toBe('/trade/spot/PURR-USDC');
    const usdt = market('PURR', 'USDT', { symbol: 'PURR-USDT', venue: true });
    for (const signedIn of [true, false]) expect(marketTarget(usdt, 'simple', () => false, signedIn)).toBe('/trade/spot/PURR-USDT');
    expect(marketTarget(usdt, 'simple', (path) => path === '/trade/spot/PURR-USDT')).toBeNull();
  });
  // Catches: a limit-only venue market (the higher-risk zone) sent to the coin page, whose simple buy places no limit order.
  it('a limit-only venue USDC market opens its spot desk, signed in or out', () => {
    const zoned = market('XRSK', 'USDC', { symbol: 'XRSK-USDC', venue: true, limitOnly: true });
    for (const signedIn of [true, false]) expect(marketTarget(zoned, 'simple', () => false, signedIn)).toBe('/trade/spot/XRSK-USDC');
  });
});

describe('coinTarget', () => {
  // Catches: a visitor pressing a coin on Markets landing on the trading desk instead of the coin's own page (#16700); both are valid paths, so no type sees it.
  it("opens a coin's own page for a visitor, while a signed-in row and pro mode keep the desk", () => {
    const btc = {
      market: market('BTC', 'USDC', { symbol: 'BTC-PERP', venue: true }),
      ticker: undefined,
      perp: { maxLeverage: '40', funding1h: null, openInterest: null },
    };
    const purr = { market: market('PURR', 'USDC', { symbol: 'PURR-USDC', venue: true }), ticker: undefined };
    expect(coinTarget(btc, 'simple', () => false, false)).toBe('/coin/BTC');
    expect(coinTarget(purr, 'simple', () => false, false)).toBe('/coin/PURR?quote=USDC');
    expect(coinTarget(btc, 'simple', () => false, true)).toBe('/trade/futures/BTC-PERP');
    expect(coinTarget(btc, 'pro', () => false, false)).toBe('/trade/futures/BTC-PERP');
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

  it("shows a perpetual's published facts, and a dash for any it does not publish, never a made-up figure", () => {
    const known = perp('BTC', { maxLeverage: '40', funding1h: '0.000012', openInterest: '2910000000' });
    expect(leverageText(known.perp)).toBe('40x');
    expect(fundingText(known.perp)).toBe('+0.0012%');
    expect(fundingText(perp('DOGE', { funding1h: '-0.000018' }).perp)).toBe('−0.0018%');
    expect(fundingText(perp('ETH', { funding1h: '0.0000125' }).perp)).toBe('+0.00125%');
    expect(interestText(known.market, known.perp)).toBe('2.91 bn USDC');
    const blank = perp('ETH');
    expect(leverageText(blank.perp)).toBeNull();
    expect(fundingText(blank.perp)).toBe('—');
    expect(interestText(blank.market, blank.perp)).toBe('—');
    expect(fundingText(undefined)).toBe('—');
  });

  // Catches: a USDC market priced or totalled as dollars ($67,812.4, $285M) in the markets list; a string in, string out, so types and lint pass it.
  it('writes a USDC or USDT price and volume with its unit, never $, which only a real USD quote gets (#15595)', () => {
    const usdc = market('BTC', 'USDC', { tickSize: '0.1' } as Partial<MarketData>);
    const usd = market('BTC', 'USD', { tickSize: '0.1' } as Partial<MarketData>);
    expect(num.marketPrice(usdc, '67812.4')).toBe('67,812.4 USDC');
    expect(num.marketPrice(usd, '67812.4')).toBe('$67,812.4');
    expect(num.marketPrice({ quote: 'USDT', tickSize: '0.00000001' }, '0.00000003')).toBe('0.00000003 USDT');
    expect(num.marketPrice(usdc, null)).toBe('—');
    expect(volumeText(usdc, { quoteVolume24h: '284500000' } as TickerRow)).toBe('285 mn USDC');
  });
});
