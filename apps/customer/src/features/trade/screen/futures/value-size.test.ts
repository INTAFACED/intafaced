import { describe, expect, it } from 'vitest';
import { sizeBelowMinimum, sizeFromValue } from './value-size';

describe('a perp buy priced above the market is judged at the best ask, as the venue judges it (#13529)', () => {
  // TEST figures from the report: a buy at 95,000 while the best ask is near 48,300.
  it('refuses a typed value that buys a size worth less than the minimum at the ask, and names the value that buys enough', () => {
    // 10 USDC at 95,000 buys 0.00010 BTC, worth 4.83 USDC at the ask. 0.00021 BTC is worth 10.143 at the ask; it costs
    // 19.95 at the 95,000 limit, so typing 19.95 buys it.
    expect(sizeFromValue({ value: '10', price: '95000', lot: '0.00001', minNotional: '10', worthAt: '48300' })).toEqual({
      ok: false,
      reason: 'below_minimum',
      minSize: '0.00021',
      minValue: '19.95',
    });
    expect(sizeFromValue({ value: '19.95', price: '95000', lot: '0.00001', minNotional: '10', worthAt: '48300' })).toEqual({
      ok: true,
      size: '0.00021',
    });
    expect(sizeFromValue({ value: '20', price: '95000', lot: '0.00001', minNotional: '10', worthAt: '48300' })).toEqual({
      ok: true,
      size: '0.00021',
    });
  });

  it('judges a typed size at the ask and names the smallest order at the limit price', () => {
    expect(sizeBelowMinimum({ size: '0.0002', price: '95000', worthAt: '48300', lot: '0.00001', minNotional: '10' })).toEqual({
      ok: false,
      reason: 'below_minimum',
      minSize: '0.00021',
      minValue: '19.95',
    });
    expect(sizeBelowMinimum({ size: '0.00021', price: '95000', worthAt: '48300', lot: '0.00001', minNotional: '10' })).toBeNull();
  });
});
