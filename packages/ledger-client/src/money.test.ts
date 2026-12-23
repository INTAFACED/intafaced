import { describe, expect, it } from 'vitest';
import { DECIMALS, MoneyError, div, formatAmount, mulBps, parseAmount } from './money.js';

describe('parse / format round trip', () => {
  it('refuses one unit past numeric(38,18) and keeps the largest amount that fits', () => {
    const fits = `${'9'.repeat(20)}.${'9'.repeat(DECIMALS)}`;
    expect(formatAmount(parseAmount(fits))).toBe(fits);
    expect(formatAmount(parseAmount(`-${fits}`))).toBe(`-${fits}`);
    expect(() => parseAmount('100000000000000000000')).toThrow(MoneyError);
    expect(() => parseAmount('-100000000000000000000')).toThrow(MoneyError);
    expect(() => parseAmount(10n ** 38n)).toThrow(MoneyError);
    expect(() => parseAmount(-(10n ** 38n))).toThrow(MoneyError);
  });

  it('refuses anything that is not a decimal string', () => {
    for (const bad of ['', 'abc', '1e18', '1,000', '0x10', '1.2.3', ' 1 2 ']) {
      expect(() => parseAmount(bad), bad).toThrow(MoneyError);
    }
  });
});

describe('arithmetic', () => {
  it('floors toward negative infinity and ceils toward positive infinity', () => {
    expect(formatAmount(div(parseAmount('-1'), parseAmount('3'), 'floor'))).toBe('-0.333333333333333334');
    expect(formatAmount(div(parseAmount('-1'), parseAmount('3'), 'ceil'))).toBe('-0.333333333333333333');
  });

  it('refuses division by zero', () => {
    expect(() => div(parseAmount('1'), parseAmount('0'))).toThrow(MoneyError);
  });
});

describe('fees (bps)', () => {
  it('rounds fees up by default, so a fee is never silently zero', () => {
    expect(formatAmount(mulBps(parseAmount('0.000000000000000001'), 1))).toBe('0.000000000000000001');
  });

  it('rejects a negative or fractional bps', () => {
    expect(() => mulBps(parseAmount('100'), -1)).toThrow(MoneyError);
    expect(() => mulBps(parseAmount('100'), 1.5)).toThrow(MoneyError);
  });
});
