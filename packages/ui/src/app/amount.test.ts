import { describe, expect, it } from 'vitest';
import { amountText, grouped, scaled, typeKey } from './amount.js';

describe('APP amounts', () => {
  it('groups the whole and keeps the cents as written', () => {
    expect(grouped('12480.52', 2)).toEqual({ whole: '12,480', cents: '.52' });
    expect(amountText('4.5342', 4)).toBe('4.5342');
    expect(amountText('120', 2)).toBe('120.00');
  });

  it('compares through scaled bigints and refuses a place it cannot hold', () => {
    expect(scaled('7520.52', 2) < scaled('120900', 2)).toBe(true);
    expect(() => scaled('1.234', 2)).toThrow(RangeError);
    expect(() => scaled('-1', 2)).toThrow(TypeError);
  });

  it('the keypad appends, takes one point, stops at the places and deletes back to 0', () => {
    let t = '0';
    for (const k of ['1', '2', '.', '.', '5', '0', '9'] as const) t = typeKey(t, k, 2);
    expect(t).toBe('12.50');
    for (let i = 0; i < 6; i++) t = typeKey(t, 'back', 2);
    expect(t).toBe('0');
  });
});
