import { describe, expect, it } from 'vitest';
import { sizeBelowMinimum, sizeFromValue } from './value-size';

describe('a size typed in the base asset, or carried from the book', () => {
  const small = (size: string, minNotional: string | null = '10') =>
    sizeBelowMinimum({ size, price: '58878', lot: '0.00001', minNotional });

  it('under the venue’s smallest order value, names the smallest order at that price (#12922)', () => {
    expect(small('0.00001')).toEqual({ ok: false, reason: 'below_minimum', minSize: '0.00017', minValue: '10.00926' });
  });

  it('says nothing for a size worth the minimum, an empty size, or a venue that publishes none', () => {
    expect(small('0.00017')).toBeNull();
    expect(small('')).toBeNull();
    expect(small('0.00001', null)).toBeNull();
    expect(sizeBelowMinimum({ size: '0.00001', price: null, lot: '0.00001', minNotional: '10' })).toBeNull();
  });
});

describe('a perp buy priced above the market is judged at the best ask, as the venue judges it (#13529)', () => {
  it('refuses a typed value that buys a size worth less than the minimum at the ask, and names the value that buys enough', () => {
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
