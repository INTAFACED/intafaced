import { describe, expect, it } from 'vitest';
import { decimalSchema, displayCents, parseAmount, signedDecimalSchema } from './money';

const parsed = (value: string): bigint | null => {
  try {
    return parseAmount(value);
  } catch {
    return null;
  }
};

const CASES = [
  '0',
  '-0',
  '1',
  '-1',
  '1.5',
  '-1.5',
  '0001',
  ' 2.25 ',
  '\t3\n',
  '1.',
  '.5',
  '+1',
  '1e5',
  '',
  ' ',
  '-',
  '1.2.3',
  '0.000000000000000001',
  '0.0000000000000000001',
  '-0.000000000000000001',
  '99999999999999999999.999999999999999999',
  '100000000000000000000',
  '-99999999999999999999.999999999999999999',
  '-100000000000000000000',
  '00000000000000000000099999999999999999999',
  '1,000',
  'NaN',
  'Infinity',
  '١٢',
  '12abc',
];

describe('the wire amount schemas are parseAmount', () => {
  it.each(CASES)('%j: unsigned accepts exactly what parseAmount reads as zero or more', (value) => {
    const v = parsed(value);
    expect(decimalSchema.safeParse(value).success).toBe(v !== null && v >= 0n);
  });
  it.each(CASES)('%j: signed accepts exactly what parseAmount reads', (value) => {
    expect(signedDecimalSchema.safeParse(value).success).toBe(parsed(value) !== null);
  });
  it('keeps the string as it came and refuses a number', () => {
    expect(decimalSchema.parse(' 2.25 ')).toBe(' 2.25 ');
    expect(signedDecimalSchema.safeParse(1).success).toBe(false);
  });
});

describe('displayCents (#14972)', () => {
  // Catches: a cent formatter that truncates, drops the grouping or leaves the raw fraction (as displayAmount(v, 2) does); a string in, string out, so types and lint pass it.
  it('rounds a USDC amount to the cent, half away from zero, grouped', () => {
    expect(displayCents('-193.04160512')).toBe('-193.04');
    expect(displayCents('19.70984113')).toBe('19.71');
    expect(displayCents('1234567.005')).toBe('1,234,567.01');
    expect(displayCents('-0.004')).toBe('0.00');
    expect(displayCents('200')).toBe('200.00');
    expect(displayCents(null)).toBe('—');
  });
});
