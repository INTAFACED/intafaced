import { beforeEach, describe, expect, it } from 'vitest';
import { MESSAGE_KEYS, coverage, en, type PartialCatalog } from './catalog.js';
import { catalogFor, hasCatalog } from './catalogs.js';
import { intlTagFor, isSupportedLocale, negotiateLocale, parseAcceptLanguage } from './locales.js';
import { AmountFormatError, formatMoney, formatNumber, formatPercent } from './format.js';
import { countRule } from '../../../tooling/lint/count-rule.mjs';
import {
  MissingMessageError,
  MissingParamError,
  createTranslator,
  resetMissingReportCache,
  type MissingReport,
  type ParamValue,
} from './t.js';

const ru: PartialCatalog = {
  'wallet.assets': {
    one: '{count} актив',
    few: '{count} актива',
    many: '{count} активов',
    other: '{count} актива',
  },
  'auth.login.title': 'Войти',
  'trade.filled': 'Исполнено {qty} {symbol}',
};

beforeEach(() => {
  resetMissingReportCache();
});

describe('i18n real-flow stories', () => {
  it('catalog completeness, interpolation, and fallback story (#12388)', () => {
    const t = createTranslator('en', en, { mode: 'dev' });
    const anyParam = new Proxy({} as Record<string, ParamValue>, {
      get: (_target, prop) => (prop === 'count' ? 2 : 'X'),
      has: () => true,
    });
    for (const key of MESSAGE_KEYS) {
      const rendered = t.tUnsafe(key, anyParam);
      expect(rendered.length, key).toBeGreaterThan(0);
      expect(rendered, key).not.toContain('{');
      expect(rendered, key).not.toContain('undefined');
    }
    const full = coverage(en);
    expect(full.missing).toEqual([]);
    expect(full.translated).toBe(full.total);
    expect(t.t('trade.filled', { qty: '1.5', symbol: 'BTC/USDT' })).toBe('Filled 1.5 BTC/USDT');
    expect(createTranslator('ru', ru, { mode: 'prod', onMissing: () => {} }).t('wallet.assets', { count: 21 })).toBe('21 актив');

    const reports: MissingReport[] = [];
    const prod = createTranslator('en', en, { mode: 'prod', onMissing: (r) => reports.push(r) });
    expect(prod.tUnsafe('never.keyed')).toBe('never.keyed');
    expect(reports).toHaveLength(1);
    expect(() => t.tUnsafe('never.keyed')).toThrow(MissingMessageError);
    expect(() => t.t('trade.filled', { qty: '1.5' } as never)).toThrow(MissingParamError);
  });

  it('formatMoney, formatNumber, and formatPercent preserve ledger precision without float conversion', () => {
    const LEDGER_PRECISION = '1234.123456789012345678';
    expect(formatMoney(LEDGER_PRECISION, 'USD', 'en', { maxFractionDigits: 18 })).toBe('$1,234.123456789012345678');
    expect(formatMoney('1234.5', 'USD', 'en')).toBe('$1,234.50');
    expect(formatMoney('1234.5', 'JPY', 'en')).toBe('¥1,235');
    expect(formatMoney('-0.5', 'USD', 'en')).toBe('-$0.50');
    expect(formatMoney('1234.12345678', 'USDT', 'en')).toBe('1,234.12345678 USDT');
    expect(() => formatMoney('1.2e3', 'USD', 'en')).toThrow(AmountFormatError);

    const renderedAr = formatMoney(LEDGER_PRECISION, 'USD', 'ar', { maxFractionDigits: 18 });
    const glyphs = Array.from({ length: 10 }, (_, d) => new Intl.NumberFormat(intlTagFor('ar')).format(d));
    const asciiDigits = [...renderedAr]
      .map((ch) => glyphs.indexOf(ch))
      .filter((i) => i >= 0)
      .join('');
    expect(asciiDigits).toBe('1234123456789012345678');

    const FORMAT = 'packages/i18n/src/format.ts';
    const { files, checked } = countRule('garden/no-number-money', [FORMAT], { strict: true });
    expect(checked).toEqual([FORMAT]);
    expect(files).toEqual({});

    expect(formatNumber('1234.123456789012345678', 'en')).toBe('1,234.123456789012345678');
    expect(formatPercent('0.0432', 'en')).toBe('4.32%');
  });

  it('locale negotiation and catalog registry resolution', () => {
    expect(isSupportedLocale('pt-BR')).toBe(true);
    expect(isSupportedLocale('kl')).toBe(false);
    expect(negotiateLocale(['pt-PT', 'en'])).toBe('pt-BR');
    expect(negotiateLocale(['zh-TW'])).toBe('zh-Hant');
    expect(negotiateLocale(parseAcceptLanguage('he-IL,he;q=0.9,en;q=0.4'))).toBe('he');
    expect(catalogFor('en')).toBe(en);
    expect(hasCatalog('en')).toBe(true);
    expect(hasCatalog('zh-CN')).toBe(false);
    expect(catalogFor('kl')).toBeUndefined();
  });
});
