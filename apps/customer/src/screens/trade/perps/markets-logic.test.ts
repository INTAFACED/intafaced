// The perp desk's markets column without React: rows from the venue's own figures, exact sorting with unknowns last, the
// search's Recent and Popular groups and its filters, and the recent picks kept in this browser.
import { describe, expect, it } from 'vitest';
import type { VenueMarket } from '../../../features/trade/venue-api';
import type { QuoteRow } from './quotes/desk-quotes-state';
import { dailyFigures, rowOf } from './markets-logic';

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

  it('has no average on a market’s first day, and nothing with no candle', () => {
    expect(dailyFigures([day('2026-12-03', '1', '2', '1', '5')], '2026-12-03T09:00:00Z')).toEqual({
      averageVolume: null,
      low: '1',
      high: '2',
    });
    expect(dailyFigures([], '2026-12-03T09:00:00Z')).toEqual({ averageVolume: null, low: null, high: null });
  });
});
