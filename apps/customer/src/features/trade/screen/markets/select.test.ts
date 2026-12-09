import { describe, expect, it } from 'vitest';
import type { MarketData } from './deps';
import { isAnnounced, marketTarget, type FilterState } from './select';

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

const base: FilterState = { tab: 'spot', chip: 'all', quote: null, query: '', sort: null, favorites: [] };

describe('marketTarget', () => {
  const btc = market('BTC');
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

describe('upcoming and delisting listings (J-cex-spot-14 #1)', () => {
  it('shows a tokenized equity, open on the venue, as announced and never tradeable (J-cex-spot-14 #10)', () => {
    expect(isAnnounced(market('XEQ', 'USD', { orderable: false, listing: 'open', assetClass: 'equity' }))).toBe(true);
    expect(isAnnounced(market('BTC', 'USD', { listing: 'open', assetClass: 'crypto' }))).toBe(false);
  });
});
