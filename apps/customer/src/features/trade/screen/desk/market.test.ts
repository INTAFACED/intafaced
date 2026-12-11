import { describe, expect, it } from 'vitest';
import './copy';
import { venueMarketNamed } from './market';




describe('the venue market an address names (#13503)', () => {
  const listed = [{ symbol: 'BTC-PERP' }, { symbol: 'kPEPE-PERP' }, { symbol: 'xyz:TSLA-PERP' }, { symbol: 'xyz:GOLD-PERP' }];
  it('takes the exact symbol, else the one market that reads the same in any case', () => {
    expect(venueMarketNamed(listed, 'xyz:TSLA-PERP')?.symbol).toBe('xyz:TSLA-PERP');
    expect(venueMarketNamed(listed, 'XYZ:TSLA-PERP')?.symbol).toBe('xyz:TSLA-PERP');
    expect(venueMarketNamed(listed, 'XYZ:GOLD-PERP')?.symbol).toBe('xyz:GOLD-PERP');
    expect(venueMarketNamed(listed, 'KPEPE-PERP')?.symbol).toBe('kPEPE-PERP');
    expect(venueMarketNamed(listed, 'btc-perp')?.symbol).toBe('BTC-PERP');
  });
  it('names none for a market not listed, no address, or two that only case tells apart', () => {
    expect(venueMarketNamed(listed, 'XYZ:NVDA-PERP')).toBeUndefined();
    expect(venueMarketNamed(listed, null)).toBeUndefined();
    const twins = [...listed, { symbol: 'XYZ:tsla-PERP' }];
    expect(venueMarketNamed(twins, 'XYZ:TSLA-PERP')).toBeUndefined();
    expect(venueMarketNamed(twins, 'XYZ:tsla-PERP')?.symbol).toBe('XYZ:tsla-PERP');
  });
});
