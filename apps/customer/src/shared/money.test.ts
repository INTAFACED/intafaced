import { describe, expect, it } from 'vitest';
import { decimalSchema, displayMoney, parseAmount, signedDecimalSchema } from './money';

/** What parseAmount itself says of a string: its value, or null when it refuses. */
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

describe('displayMoney (#14972)', () => {
  // Catches: displayMoney truncating, rounding the wrong way, dropping the grouping or printing -0.00 (#14972); it returns a plain string, so no type checks its digits.
  it('rounds an amount half-up to cents and groups it', () => {
    expect(displayMoney('-193.04160512')).toBe('-193.04');
    expect(displayMoney('19.7098')).toBe('19.71');
    expect(displayMoney('1234.5')).toBe('1,234.50');
    expect(displayMoney('-0.004')).toBe('0.00');
    expect(displayMoney(null)).toBe('—');
  });
});
