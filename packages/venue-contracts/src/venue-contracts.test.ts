import { describe, expect, it } from 'vitest';
import { venueSymbolBody } from './market.js';

describe('venueSymbolBody', () => {
  it("drops a HIP-3 market's lower-case DEX prefix and nothing else", () => {
    expect(venueSymbolBody('xyz:TSLA-PERP')).toBe('TSLA-PERP');
    expect(venueSymbolBody('BTC-PERP')).toBe('BTC-PERP');
    expect(venueSymbolBody('XYZ:TSLA-PERP')).toBe('XYZ:TSLA-PERP');
    expect(venueSymbolBody('a:b:C')).toBe('b:C');
  });
});
