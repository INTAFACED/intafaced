import { describe, expect, it } from 'vitest';
import { sizeBelowMinimum, sizeFromValue, sizingPrice } from './value-size';

const at = (value: string, price: string | null = '90000', minNotional: string | null = null) =>
  sizeFromValue({ value, price, lot: '0.001', minNotional });

describe('a size typed as a value in the quote currency', () => {
  it('rounds down to the venue’s step, so the order never comes to more than the value', () => {
    expect(at('1000')).toEqual({ ok: true, size: '0.011' });
    expect(at('989.999999999999999999')).toEqual({ ok: true, size: '0.01' });
    expect(at('990')).toEqual({ ok: true, size: '0.011' });
  });

  it('keeps every digit of a large value', () => {
    expect(sizeFromValue({ value: '123456789012345678.9', price: '1', lot: '0.1', minNotional: null })).toEqual({
      ok: true,
      size: '123456789012345678.9',
    });
  });

  it('under one step, names the smallest order and what it comes to', () => {
    expect(at('89.99')).toEqual({ ok: false, reason: 'below_minimum', minSize: '0.001', minValue: '90' });
  });

  it('under the venue’s smallest order value once rounded down, names the first step at or above it', () => {
    // 110 at 3 a unit rounds down to 36 units, 108: under 110, which takes 37 units.
    expect(sizeFromValue({ value: '110', price: '3', lot: '1', minNotional: '110' })).toEqual({
      ok: false,
      reason: 'below_minimum',
      minSize: '37',
      minValue: '111',
    });
    expect(sizeFromValue({ value: '111', price: '3', lot: '1', minNotional: '110' })).toEqual({ ok: true, size: '37' });
  });

  it('sizes nothing without a value or a price', () => {
    for (const value of ['', 'abc', '0', '-5']) expect(at(value)).toEqual({ ok: false, reason: 'no_value' });
    for (const price of [null, '', '0']) expect(at('100', price)).toEqual({ ok: false, reason: 'no_price' });
  });

  it('is sized at the order’s price, and a market sell at the bid it fills at when that is above its worst price', () => {
    expect(sizingPrice('limit', 'sell', '91000', '90000')).toBe('91000');
    expect(sizingPrice('market', 'buy', '90450', '89990')).toBe('90450');
    expect(sizingPrice('market', 'sell', '89541', '89990')).toBe('89990');
    expect(sizingPrice('market', 'sell', '89541', null)).toBe('89541');
  });
});

describe('a size typed in the base asset, or carried from the book', () => {
  const small = (size: string, minNotional: string | null = '10') =>
    sizeBelowMinimum({ size, price: '58878', lot: '0.00001', minNotional });

  it('under the venue’s smallest order value, names the smallest order at that price (#12922)', () => {
    // 0.00001 BTC at 58,878 is 0.58878 USDC; 10 USDC takes 17 lots, 0.00017 BTC, worth 10.00926.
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
