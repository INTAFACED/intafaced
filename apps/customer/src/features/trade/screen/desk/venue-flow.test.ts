import { describe, expect, it } from 'vitest';
import { shownMarketAt } from './venue-flow';



describe('the venue market as the desk shows its prices (#13866)', () => {
  const purr = { symbol: 'PURR-USDC', tickSize: '0.00000001', priceSignificantFigures: 5 };
  it('steps a spot price by the venue’s significant figures, not its 8-place tick', () => {
    expect(shownMarketAt(purr, '4.5795').tickSize).toBe('0.0001');
    expect(shownMarketAt(purr, '0.012345').tickSize).toBe('0.000001');
    expect(shownMarketAt(purr, '54731').tickSize).toBe('1');
  });
  it('keeps the tick where it is coarser, with no cap, and while no price is read', () => {
    expect(shownMarketAt({ ...purr, tickSize: '0.01' }, '4.5795').tickSize).toBe('0.01');
    expect(shownMarketAt({ ...purr, priceSignificantFigures: null }, '4.5795')).toEqual({ ...purr, priceSignificantFigures: null });
    expect(shownMarketAt(purr, null)).toBe(purr);
  });
});

