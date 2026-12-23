import { describe, expect, it } from 'vitest';
import { parsePasted, roundDecimal, stepDecimal } from './amount-input-logic.js';

describe('roundDecimal (rounding)', () => {
  it('truncates toward zero in down mode, never rounding an amount up', () => {
    expect(roundDecimal('0.123456789', 8, 'down')).toBe('0.12345678');
    expect(roundDecimal('1.999', 2, 'down')).toBe('1.99');
    expect(roundDecimal('1.999', 0, 'down')).toBe('1');
  });
});

describe('parsePasted (paste and locale separators)', () => {
  const en = { precision: 8 };
  const de = { precision: 8, decimalSeparator: ',' as const };

  it('never reads a decimal as a group mark (0,5 is 0.5, not 5)', () => {
    expect(parsePasted('0,5', en)).toBe('0.5');
    expect(parsePasted('12,5', en)).toBe('12.5');
    expect(parsePasted('0,123', en)).toBe('0.123');
    expect(parsePasted('1,23', en)).toBe('1.23');
  });

  it('reads one mark with three digits after it by the person locale', () => {
    expect(parsePasted('1,234', en)).toBe('1234');
    expect(parsePasted('1.234', en)).toBe('1.234');
    expect(parsePasted('1,234', de)).toBe('1.234');
    expect(parsePasted('1.234', de)).toBe('1234');
  });
});

describe('stepDecimal (arrow keys and steppers, by tick size, bigint)', () => {
  it('is exact with 18 decimals (no float anywhere)', () => {
    expect(stepDecimal('0.000000000000000001', '0.000000000000000001', 1, { precision: 18 })).toBe('0.000000000000000002');
  });
});

describe('parsePasted (no silent misreads)', () => {
  it('rejects exponent notation and letters between digits instead of misreading them', () => {
    const p8 = { precision: 8 };
    expect(parsePasted('1e5', p8)).toBeNull();
    expect(parsePasted('1E5', p8)).toBeNull();
    expect(parsePasted('1.5e-3', p8)).toBeNull();
    expect(parsePasted('1.5 BTC (2 orders)', p8)).toBeNull();
    expect(parsePasted('1x2', p8)).toBeNull();
  });
});

describe("parsePasted (the app's own figures in the person's language)", () => {
  // Catches: a figure the app itself shows in a supported language that pastes back as nothing (lakh grouping in
  // hi, bn, gu; native digits in bn, mr, ne, my; Arabic marks in ar, fa, sd), whatever decimal mark the box is set to.
  // Only a sweep over every language's real formatter output sees a language whose figures are refused.

  // Catches: a reader made looser for lakhs, native digits or Arabic marks that now takes two numbers, or a lakh
  // grouping in a language that never writes one, as a single larger amount, or drops a digit it cannot read
  // (12𝟓 read as 12). The sweep above only pastes well-formed figures, so it can't see a misread.
  it('refuses lakh grouping outside lakh languages, malformed groups and digits it cannot read', () => {
    const p2 = (locale: string) => ({ precision: 2, locale });
    expect(parsePasted('12,34,567.89', p2('hi'))).toBe('1234567.89');
    expect(parsePasted('1,00,000', p2('hi'))).toBe('100000');
    for (const [pasted, locale] of [
      ['1,23,456', 'en'],
      ['12,34,567.89', 'en'],
      ['1.23.456', 'de'],
      ['1,2,34,567', 'hi'],
      ['123,45,678', 'hi'],
      ['12,34,56', 'hi'],
      ['12,345,67', 'hi'],
      ['١٬٢٣', 'ar'],
      ['١٬٢٣٤.٥٦٫٧', 'ar'],
      ['١٬٢٣٤,٥', 'ar'],
      ['١٫٢٫٣', 'ar'],
      ['12\u{1D7D3}', 'en'],
      ['\u{1D7D3}12', 'en'],
    ] as const) {
      expect({ pasted, locale, read: parsePasted(pasted, p2(locale)) }).toEqual({ pasted, locale, read: null });
    }
  });
});
