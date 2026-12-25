import { formatMoney, formatNumber, SUPPORTED_LOCALES } from '@intafaced/i18n';
import { expect, it } from 'vitest';
import { fmtAmount, fmtPrice, fmtUsd } from './format';

it('keeps the exact inbox amount, local digits and USD placement in every display language', () => {
  for (const { code: locale } of SUPPORTED_LOCALES) {
    const value = '1234567890123456789.000000000000000001';
    expect(fmtAmount(value, { locale, places: 18 })).toBe(formatNumber(value, locale));
    expect(fmtPrice('0.000000000000000001', '0.01', { locale })).toBe(formatNumber('0.000000000000000001', locale));
    expect(fmtUsd('-0.00345', { locale })).toBe('−' + formatMoney('0.0035', 'USD', locale, { minFractionDigits: 2, maxFractionDigits: 4 }));
    expect(fmtUsd('999.999', { locale })).toBe(formatMoney('1000', 'USD', locale));
  }
});
