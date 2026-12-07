import { describe, expect, it } from 'vitest';
import { fitsPlaces, parseQuickSizes } from './trading-settings';

describe('quick sizes', () => {
  it('refuses zero, negatives, exponents, separators and too many places, without rounding', () => {
    for (const bad of ['0', '0.0', '-1', '1e3', '1,000.5x', '.5', '1.', '0.1234567890123456789', 'abc'])
      expect(parseQuickSizes(bad), bad).toEqual({ ok: false, reason: 'invalid' });
  });
  it('knows whether a size fits the market precision', () => {
    expect(fitsPlaces('0.25', 2)).toBe(true);
    expect(fitsPlaces('0.255', 2)).toBe(false);
    expect(fitsPlaces('5', 0)).toBe(true);
  });
});
