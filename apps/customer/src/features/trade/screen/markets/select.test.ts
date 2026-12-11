import { describe, expect, it } from 'vitest';
import type { MarketData } from './deps';
import { isAnnounced, marketTarget } from './select';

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

describe('marketTarget', () => {
  const btc = market('BTC');
  it('no target while the desk is hidden too (the beta leaves it out), so the row draws its name with no link', () => {
    expect(marketTarget(btc, 'pro', (path) => path === '/trade/spot/BTC-USDT')).toBeNull();
    expect(marketTarget(btc, 'simple', () => true)).toBeNull();
  });
  it("the venue's market opens its spot desk in either mode, signed in or out, never the coin page or the Buy card", () => {
    const purr = market('PURR', 'USDC', { symbol: 'PURR-USDC', venue: true });
    for (const mode of ['simple', 'pro'] as const)
      for (const signedIn of [true, false]) expect(marketTarget(purr, mode, () => false, signedIn)).toBe('/trade/spot/PURR-USDC');
    expect(marketTarget(purr, 'simple', (path) => path === '/trade/spot/PURR-USDC')).toBeNull();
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
