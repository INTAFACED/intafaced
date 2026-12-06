import { describe, expect, it } from 'vitest';
import { linkedMarketSymbolSchema, marketSymbolSchema } from './market-symbol.js';

/** Each shape the venue door lists (packages/venue-hyperliquid/src/core.ts, readMarkets and readDex), and our own. */
const OURS = ['BTC/USDT', 'ETH/USDT', 'IFC/USDT', 'WBTC.e/USDC', 'BTC/USDT:USDT'];
const VENUE_PERP = ['BTC-PERP', 'kPEPE-PERP', 'HYPE-PERP'];
const VENUE_DEX_PERP = ['xyz:TSLA-PERP', 'flx:GOLD-PERP'];
const VENUE_SPOT = ['PURR-USDC', 'HYPE-USDC', 'UBTC-USDC'];
const VENUE_INDEXED = ['PURR-USDC@5', 'TEST-USDC@1035'];
const MALFORMED = [
  '',
  'BTC',
  'BTC USDT',
  'BTC/',
  '/USDT',
  'BTC/USDT/X',
  'BTC-',
  '-PERP',
  'BTC-PERP-PERP',
  'XYZ:TSLA-PERP',
  ':TSLA-PERP',
  'xyz:',
  'PURR-USDC@',
  'PURR-USDC@x',
  'PURR-USDC@1@2',
  'BTC-PERP; drop',
  `${'A'.repeat(33)}-PERP`,
];

describe('market symbol: one rule for every saved view record', () => {
  it.each([...OURS, ...VENUE_PERP, ...VENUE_DEX_PERP, ...VENUE_SPOT, ...VENUE_INDEXED])('accepts %s', (symbol) => {
    expect(marketSymbolSchema.safeParse(symbol).success).toBe(true);
    expect(linkedMarketSymbolSchema.safeParse(symbol).success).toBe(true);
  });

  it.each(MALFORMED)('refuses the malformed %j', (symbol) => {
    expect(marketSymbolSchema.safeParse(symbol).success).toBe(false);
  });

  it('a link group may still carry a perpetual by its base alone, as stored before; a list or layout may not', () => {
    for (const base of ['BTC', 'xyz:TSLA']) {
      expect(linkedMarketSymbolSchema.safeParse(base).success).toBe(true);
      expect(marketSymbolSchema.safeParse(base).success).toBe(false);
    }
    for (const bad of ['', 'BTC USDT', 'BTC/USDT/X', 'PURR-USDC@x']) expect(linkedMarketSymbolSchema.safeParse(bad).success).toBe(false);
  });
});
