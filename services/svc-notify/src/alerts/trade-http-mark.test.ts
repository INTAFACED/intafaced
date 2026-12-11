import { describe, expect, it } from 'vitest';
import { midDecimalString, priceFromTicker } from './trade-http-mark.js';

describe('midDecimalString / priceFromTicker (no invent)', () => {
  it('keeps the half tick of an odd bid+ask sum instead of answering the bid (#10281)', () => {
    expect(midDecimalString('100', '101')).toBe('100.5');
    expect(midDecimalString('100.01', '100.02')).toBe('100.015');
    expect(midDecimalString('0.1', '0.2')).toBe('0.15');
    expect(midDecimalString('0.01', '0.02')).toBe('0.015');
    expect(priceFromTicker({ bid: '100', ask: '101', last: '99' })).toEqual({
      price: '100.5',
      quality: 'mid',
    });
  });
});
