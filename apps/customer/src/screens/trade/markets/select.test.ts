import { describe, expect, it } from 'vitest';
import type { MarketData, TickerRow } from './deps';
import { entriesFor, fundingText, interestText, leverageText, isAnnounced, spreadRatio, spreadText } from './select';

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

describe('entriesFor', () => {
  it('drops markets that are not orderable', () => {
    expect(entries.map((entry) => entry.market.symbol)).not.toContain('SIM-USDT');
    expect(entries).toHaveLength(5);
  });
});

describe('spread', () => {
  const book = (bid: string | null, ask: string | null) => ticker('BTC-USDT', '100', null, null, { bid, ask });
  it('is unknown, never zero, when a side is missing, not above zero, or the book is crossed', () => {
    for (const t of [book(null, '101'), book('99', null), book('0', '101'), book('101', '99'), undefined]) {
      expect(spreadRatio(t)).toBeNull();
      expect(spreadText(t)).toBe('—');
    }
  });
});

describe('upcoming and delisting listings (J-cex-spot-14 #1)', () => {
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
    expect(interestText(known.market, known.perp)).toBe('$2.9B');
    const blank = perp('ETH');
    expect(leverageText(blank.perp)).toBeNull();
    expect(fundingText(blank.perp)).toBe('—');
    expect(interestText(blank.market, blank.perp)).toBe('—');
    expect(fundingText(undefined)).toBe('—');
  });
});
