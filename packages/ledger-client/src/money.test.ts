import { describe, expect, it } from 'vitest';
import { DECIMALS, MoneyError, formatAmount, parseAmount } from './money.js';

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

});




