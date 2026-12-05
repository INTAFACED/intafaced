import { describe, expect, it } from 'vitest';
import { minimumPrice, sizeBelowMinimum, sizeFromValue, sizingPrice } from './value-size';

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

describe('a market order’s worth against the venue’s smallest order, at the price it would fill at (#13002)', () => {
  const book = { bid: '89990', ask: '90000' };

  it('is the best ask for a market buy and the best bid for a market sell, never the worst price', () => {
    expect(minimumPrice('market', 'buy', '90450', book)).toBe('90000');
    expect(minimumPrice('market', 'sell', '89541', book)).toBe('89990');
  });

  it('is the order’s own price for a limit order, and for a market order with no best price on its side', () => {
    expect(minimumPrice('limit', 'buy', '91000', book)).toBe('91000');
    expect(minimumPrice('limit', 'sell', '88000', book)).toBe('88000');
    expect(minimumPrice('market', 'buy', '90450', { bid: '89990', ask: null })).toBe('90450');
    expect(minimumPrice('market', 'sell', '89541', { bid: null, ask: '90000' })).toBe('89541');
  });

  it('refuses a market buy just under the minimum at the ask, though it is worth the minimum at its worst price', () => {
    // 0.000111 BTC is 9.99 USDC at the 90,000 ask, under 10; at the 90,450 worst price it would be 10.03995.
    const minAt = minimumPrice('market', 'buy', '90450', book);
    expect(sizeBelowMinimum({ size: '0.000111', price: minAt, lot: '0.000001', minNotional: '10' })).toEqual({
      ok: false,
      reason: 'below_minimum',
      minSize: '0.000112',
      minValue: '10.08',
    });
    expect(sizeBelowMinimum({ size: '0.000112', price: minAt, lot: '0.000001', minNotional: '10' })).toBeNull();
  });

  it('sizes a value at the worst price, so it never spends more, and checks the minimum at the ask', () => {
    // 10.04 at the 90,450 worst price rounds down to 0.000111 BTC: 9.99 USDC at the ask, under 10.
    const below = sizeFromValue({ value: '10.04', price: '90450', lot: '0.000001', minNotional: '10', minAt: '90000' });
    // The smallest order worth 10 at the ask is 0.000112 BTC; a value of 10.1304 at the worst price sizes to it.
    expect(below).toEqual({ ok: false, reason: 'below_minimum', minSize: '0.000112', minValue: '10.1304' });
    expect(sizeFromValue({ value: '10.1304', price: '90450', lot: '0.000001', minNotional: '10', minAt: '90000' })).toEqual({
      ok: true,
      size: '0.000112',
    });
  });
});
