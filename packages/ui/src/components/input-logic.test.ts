import { describe, expect, it } from 'vitest';
import { decimalRefusalWords, readTypedDecimal } from './input-logic.js';

const p8 = { precision: 8 };
const p18 = { precision: 18 };

const typed = (raw: string, opts: { precision: number; decimalSeparator?: '.' | ',' }) => readTypedDecimal(raw, opts);

describe('readTypedDecimal (typing)', () => {
  it('refuses the 19th decimal while typing, never cutting it to another number', () => {
    expect(typed('0.1234567890123456789', p18)).toEqual({ refused: 'decimals' });
  });

  it('refuses letters and symbols as a whole, never dropping the one key', () => {
    expect(typed('12a', p8)).toEqual({ refused: 'characters' });
    expect(typed('abc', p8)).toEqual({ refused: 'characters' });
    expect(typed('1e2', p8)).toEqual({ refused: 'characters' });
  });

  it('has no negatives: a minus sign is refused, never dropped ("-3" is not 3)', () => {
    expect(typed('-', p8)).toEqual({ refused: 'characters' });
    expect(typed('-3', p8)).toEqual({ refused: 'characters' });
  });

  it('names each refusal in words', () => {
    expect(decimalRefusalWords('decimals', 4)).toBe('Up to 4 decimal places');
    expect(decimalRefusalWords('decimals', 1)).toBe('Up to 1 decimal place');
    expect(decimalRefusalWords('whole', 0)).toBe('Whole numbers only');
    expect(decimalRefusalWords('marks', 2)).toBe('One decimal point only');
    expect(decimalRefusalWords('characters', 2)).toBe('Numbers only');
    expect(decimalRefusalWords('grouping', 18)).toBe('No thousands separators');
  });
});

describe('either decimal mark types the decimal point', () => {
  it('a "," on a "." keyboard is the same number as a "."', () => {
    expect(typed('0,02', { precision: 4 })).toEqual(typed('0.02', { precision: 4 }));
    expect(typed('0,02', { precision: 4 })).toEqual({ value: '0.02' });
    expect(typed('1500,5', { precision: 1 })).toEqual({ value: '1500.5' });
  });

  it('a "." on a "," keyboard is the same number as a ","', () => {
    expect(typed('1.5', { precision: 2, decimalSeparator: ',' })).toEqual({ value: '1.5' });
    expect(typed('1,5', { precision: 2, decimalSeparator: ',' })).toEqual({ value: '1.5' });
  });

  it('"1,234" is refused, never read as 1234 or 1.234', () => {
    expect(typed('1,234', { precision: 2 })).toEqual({ refused: 'grouping' });
    expect(typed('1,234', { precision: 18 })).toEqual({ refused: 'grouping' });
  });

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

  it("the keyboard's own mark before three digits is still the decimal point", () => {
    expect(typed('1.000', { precision: 18 })).toEqual({ value: '1.000' });
    expect(typed('12.345', { precision: 3 })).toEqual({ value: '12.345' });
  });

  it('a "," that cannot be a thousands separator is the decimal point at high precision', () => {
    expect(typed('0,125', { precision: 18 })).toEqual({ value: '0.125' });
    expect(typed('1234,567', { precision: 18 })).toEqual({ value: '1234.567' });
    expect(typed('1,0005', { precision: 18 })).toEqual({ value: '1.0005' });
    expect(typed('1,00', { precision: 18 })).toEqual({ value: '1.00' });
  });
});
