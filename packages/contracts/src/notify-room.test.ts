import { describe, expect, it } from 'vitest';
import { alertMarketSchema } from './notify-room.js';

describe('the market a price alert watches', () => {
  it('takes a venue symbol with its DEX prefix, as the venue lists it', () => {
    for (const symbol of ['BTC-PERP', 'xyz:GOLD-PERP', 'xyz:TSLA-PERP', 'BTC/USDC'])
      expect(alertMarketSchema.safeParse({ kind: 'venue', symbol }).success, symbol).toBe(true);
  });
  it('still refuses a symbol that is not one: a bare or upper-case prefix, a second colon, a space', () => {
    for (const symbol of [':GOLD-PERP', 'XYZ:GOLD-PERP', 'xyz:abc:GOLD', 'xyz: GOLD', 'GOLD PERP', '-GOLD', 'xyz:'])
      expect(alertMarketSchema.safeParse({ kind: 'venue', symbol }).success, symbol).toBe(false);
  });
});
