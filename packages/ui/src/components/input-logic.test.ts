import { describe, expect, it } from 'vitest';
import { readTypedDecimal } from './input-logic.js';

const typed = (raw: string, opts: { precision: number; decimalSeparator?: '.' | ',' }) => readTypedDecimal(raw, opts);

describe('either decimal mark types the decimal point', () => {
  it('a thousands-style "," on a "." keyboard is never read as a decimal point at any precision', () => {
    for (const precision of [3, 4, 8, 18]) {
      expect(typed('1,000', { precision })).toEqual({ refused: 'grouping' });
      expect(typed('2,500', { precision })).toEqual({ refused: 'grouping' });
      expect(typed('12,345', { precision })).toEqual({ refused: 'grouping' });
      expect(typed('999,999', { precision })).toEqual({ refused: 'grouping' });
    }
  });

  it('a thousands-style "." on a "," keyboard is never read as a decimal point', () => {
    expect(typed('1.000', { precision: 18, decimalSeparator: ',' })).toEqual({ refused: 'grouping' });
    expect(typed('1,000', { precision: 18, decimalSeparator: ',' })).toEqual({ value: '1.000' });
  });
});
