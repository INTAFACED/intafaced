import { describe, expect, it } from 'vitest';
import { savedScreenSchema } from '@intafaced/contracts/watchlists-preferences';
import type { MarketRow, TickerRow } from '../../../data';
import { BLANK_FILTERS, SCREEN_STARTS, orderRows, screen, startOf } from './model';

const market = (symbol: string): MarketRow => {
  const [base, quote] = symbol.split('/') as [string, string];
  return { symbol, base, quote, orderable: true, tickSize: '0.01', lotSize: '0.0001', minAmount: null, listedAt: null };
};
const ticker = (symbol: string, last: string, changePct24h: string | null, volume = '10'): TickerRow => ({
  symbol,
  last,
  bid: null,
  ask: null,
  open24h: null,
  high24h: null,
  low24h: null,
  change24h: null,
  changePct24h,
  baseVolume24h: volume,
  quoteVolume24h: null,
  windowStart: null,
  source: 'server',
});

const symbols = (result: ReturnType<typeof screen>) => result.rows.map((row) => row.market.symbol);






describe('the four starts over perpetuals', () => {
  const perp = (base: string): MarketRow => ({ ...market(`${base}/USDC`), symbol: `${base}-PERP` });
  const perps = ['NEW', 'BTC', 'ETH', 'SOL'].map(perp);
  const prices = {
    'BTC-PERP': { ...ticker('BTC-PERP', '65000', '0.01', '10'), quoteVolume24h: '650000' },
    'ETH-PERP': { ...ticker('ETH-PERP', '3000', '-0.04', '100'), quoteVolume24h: '300000' },
    'SOL-PERP': { ...ticker('SOL-PERP', '150', '-0.002', '1000'), quoteVolume24h: '150000' },
  };
  const funding = { 'BTC-PERP': '-0.00001', 'ETH-PERP': '-0.00003', 'SOL-PERP': '0.0000125', 'NEW-PERP': null };
  const filters = { ...BLANK_FILTERS, kind: 'perpetual' as const };
  const ordered = (start: keyof typeof SCREEN_STARTS) =>
    orderRows(screen(perps, prices, filters, null, funding).rows, SCREEN_STARTS[start], 'perpetual').map((row) => row.market.base);

  it('order every market by its figure; a missing one is last, never a zero between a gain and a loss', () => {
    expect(ordered('gainers')).toEqual(['BTC', 'SOL', 'ETH', 'NEW']);
    expect(ordered('losers')).toEqual(['ETH', 'SOL', 'BTC', 'NEW']);
    expect(ordered('volume')).toEqual(['BTC', 'ETH', 'SOL', 'NEW']);
    expect(ordered('funding')).toEqual(['SOL', 'BTC', 'ETH', 'NEW']);
  });

  it('hold a volume bound against the value traded', () => {
    expect(symbols(screen(perps, prices, { ...filters, volumeMin: '200000' }, null))).toEqual(['BTC-PERP', 'ETH-PERP']);
  });

  it('reopen from a saved screen as the same start; a screen saved before orders were kept has none', () => {
    const old = { id: 's-1', name: 'Old', filters: BLANK_FILTERS, columns: ['last'], changeTimeframe: '24h' };
    const scan = { ...old, filters, columns: ['last', 'funding'], sort: SCREEN_STARTS.funding };
    expect(savedScreenSchema.parse(old)).toEqual(old);
    expect(startOf(savedScreenSchema.parse(old).sort)).toBeNull();
    expect(savedScreenSchema.parse(JSON.parse(JSON.stringify(scan)))).toEqual(scan);
    expect(startOf(savedScreenSchema.parse(scan).sort)).toBe('funding');
  });
});
