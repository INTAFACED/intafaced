import { describe, expect, it, beforeEach } from 'vitest';
import { countRule } from '../../../tooling/lint/count-rule.mjs';
import { formatMoney, formatPercent } from './format.js';
import { resetMissingReportCache } from './t.js';

beforeEach(() => {
  resetMissingReportCache();
});

describe('formatMoney — decimal strings, never floats', () => {
  const LEDGER_PRECISION = '1234.123456789012345678';

  it('preserves all 18 decimal places the ledger carries', () => {
    expect(formatMoney(LEDGER_PRECISION, 'USD', 'en', { maxFractionDigits: 18 })).toBe('$1,234.123456789012345678');
  });

  it('contains no float conversion anywhere in its code, by the lint rule run strict', () => {
    const FORMAT = 'packages/i18n/src/format.ts';
    const { files, checked } = countRule('garden/no-number-money', [FORMAT], { strict: true });
    expect(checked).toEqual([FORMAT]);
    expect(files).toEqual({});
  }, 60_000);

  it('rounds display precision half-up on the digit string, not through a float', () => {
    expect((2.675).toFixed(2)).toBe('2.67');
    expect(formatMoney('2.675', 'USD', 'en')).toBe('$2.68');
    expect(formatMoney('0.005', 'USD', 'en')).toBe('$0.01');
    expect(formatMoney('0.994999999999999999', 'USD', 'en')).toBe('$0.99');
    expect(formatMoney('9.999', 'USD', 'en')).toBe('$10.00');
  });

  it('defaults to the ISO minor units from the config fiat registry', () => {
    expect(formatMoney('1234.5', 'USD', 'en')).toBe('$1,234.50');
    expect(formatMoney('1234.5', 'JPY', 'en')).toBe('¥1,235');
    expect(formatMoney('1234.5678', 'KWD', 'en')).toMatch(/^KWD\s1,234\.568$/);
  });

  it('keeps the sign on a negative sub-unit amount, where BigInt has no -0', () => {
    expect(formatMoney('-0.5', 'USD', 'en')).toBe('-$0.50');
    expect(formatMoney('-1234.5', 'USD', 'en')).toBe('-$1,234.50');
    expect(formatMoney('-0.00', 'USD', 'en')).toBe('$0.00');
  });
});

describe('formatNumber / formatPercent / dates', () => {
  it('shifts the decimal point for percentages instead of multiplying', () => {
    expect(formatPercent('0.0432', 'en')).toBe('4.32%');
    expect(formatPercent('0.123456789012345678', 'en', { maxFractionDigits: 16 })).toBe('12.3456789012345678%');
    expect(formatPercent('-0.05', 'en', { minFractionDigits: 2 })).toBe('-5.00%');
    expect(formatPercent('0.05', 'en', { signDisplay: true })).toBe('+5%');
    expect(formatPercent('0.05', 'tr')).toBe('%5');
  });
});
