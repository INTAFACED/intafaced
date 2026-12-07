import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MESSAGE_KEYS, coverage, en, type PartialCatalog } from './catalog.js';
import { catalogFor, hasCatalog } from './catalogs.js';
import { intlTagFor, isRtl, isSupportedLocale, negotiateLocale, parseAcceptLanguage } from './locales.js';
import { AmountFormatError, formatMoney, formatNumber, formatPercent } from './format.js';
import * as formatModule from './format.js';
import { countPlanted, countRule } from '../../../tooling/lint/count-rule.mjs';
import {
  MissingMessageError,
  MissingParamError,
  createTranslator,
  resetMissingReportCache,
  type MissingReport,
  type ParamValue,
} from './t.js';

// ── Fixtures ────────────────────────────────────────────────────────────────

/**
 * A partial Russian catalog. Russian selects `one` / `few` / `many` on integers
 * — a `n === 1 ? a : b` ternary is wrong for 2, 3, 4, 22, 23 …
 */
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

/** Arabic uses all six CLDR categories. Markers are ASCII so the assertions stay legible. */
const ar: PartialCatalog = {
  'wallet.assets': {
    zero: 'ZERO {count}',
    one: 'ONE {count}',
    two: 'TWO {count}',
    few: 'FEW {count}',
    many: 'MANY {count}',
    other: 'OTHER {count}',
  },
};

function collect(): { reports: MissingReport[]; onMissing: (r: MissingReport) => void } {
  const reports: MissingReport[] = [];
  return { reports, onMissing: (r) => reports.push(r) };
}

beforeEach(() => {
  resetMissingReportCache();
});

// ── Catalog ─────────────────────────────────────────────────────────────────

describe('catalog — the key set is closed and complete', () => {
  it('makes every key reachable and renderable with no leftover placeholders', () => {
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
  });

  it('reports translation coverage honestly', () => {
    const full = coverage(en);
    expect(full.missing).toEqual([]);
    expect(full.translated).toBe(full.total);

    const partial = coverage(ru);
    expect(partial.translated).toBe(3);
    expect(partial.missing.length).toBe(MESSAGE_KEYS.length - 3);
  });

  it('rejects an unknown key and a missing param at compile time', () => {
    const t = createTranslator('en', en, { mode: 'dev' });
    // @ts-expect-error — key is not in the catalog.
    expect(() => t.t('trade.order.invented')).toThrow(MissingMessageError);
    // @ts-expect-error — `trade.filled` requires { qty, symbol }.
    expect(() => t.t('trade.filled', { qty: '1' })).toThrow(MissingParamError);
  });
});

// ── Interpolation ───────────────────────────────────────────────────────────

describe('interpolation', () => {
  it('substitutes named params', () => {
    const t = createTranslator('en', en, { mode: 'dev' });
    expect(t.t('trade.filled', { qty: '1.5', symbol: 'BTC/USDT' })).toBe('Filled 1.5 BTC/USDT');
    expect(t.t('trade.convert.rate', { from: 'BTC', to: 'USDT', rate: '64000.5' })).toBe('1 BTC = 64000.5 USDT');
  });

  it('localises numeric params rather than pasting raw digits', () => {
    const t = createTranslator('ru', ru, { mode: 'prod', onMissing: () => {} });
    // ru groups with a no-break space; the point is that Intl decided, not us.
    expect(t.t('wallet.assets', { count: 21 })).toBe('21 актив');
  });

  it('throws in dev when a param is missing — never renders "undefined"', () => {
    const t = createTranslator('en', en, { mode: 'dev' });
    // @ts-expect-error — deliberately omitting `symbol` to prove the runtime guard.
    expect(() => t.t('trade.filled', { qty: '1.5' })).toThrow(MissingParamError);
  });

  it('leaves the placeholder visible and reports in prod when a param is missing', () => {
    const { reports, onMissing } = collect();
    const t = createTranslator('en', en, { mode: 'prod', onMissing });

    // @ts-expect-error — deliberately omitting `symbol`.
    const rendered = t.t('trade.filled', { qty: '1.5' });

    expect(rendered).toBe('Filled 1.5 {symbol}');
    expect(rendered).not.toContain('undefined');
    expect(reports).toEqual([{ kind: 'missing-param', key: 'trade.filled', locale: 'en', param: 'symbol' }]);
  });
});

// ── Pluralisation ───────────────────────────────────────────────────────────

describe('pluralisation via Intl.PluralRules', () => {
  it('selects Russian one / few / many — the case a ternary gets wrong', () => {
    const t = createTranslator('ru', ru, { mode: 'prod', onMissing: () => {} });

    expect(t.t('wallet.assets', { count: 1 })).toBe('1 актив');
    expect(t.t('wallet.assets', { count: 2 })).toBe('2 актива');
    expect(t.t('wallet.assets', { count: 5 })).toBe('5 активов');
    expect(t.t('wallet.assets', { count: 21 })).toBe('21 актив');
    expect(t.t('wallet.assets', { count: 22 })).toBe('22 актива');

    // English would have produced the plural form for every count above 1.
    const enT = createTranslator('en', en, { mode: 'dev' });
    expect(enT.t('wallet.assets', { count: 1 })).toBe('1 asset');
    expect(enT.t('wallet.assets', { count: 2 })).toBe('2 assets');
    expect(enT.t('wallet.assets', { count: 21 })).toBe('21 assets');
  });

  it('selects all six Arabic categories', () => {
    const t = createTranslator('ar', ar, { mode: 'prod', onMissing: () => {} });

    expect(t.t('wallet.assets', { count: 0 })).toMatch(/^ZERO /);
    expect(t.t('wallet.assets', { count: 1 })).toMatch(/^ONE /);
    expect(t.t('wallet.assets', { count: 2 })).toMatch(/^TWO /);
    expect(t.t('wallet.assets', { count: 3 })).toMatch(/^FEW /);
    expect(t.t('wallet.assets', { count: 11 })).toMatch(/^MANY /);
    expect(t.t('wallet.assets', { count: 100 })).toMatch(/^OTHER /);
  });

  it('falls back to English for a category the translation has not filled in', () => {
    const { reports, onMissing } = collect();
    const thin: PartialCatalog = { 'wallet.assets': { other: '{count} активов' } };
    const t = createTranslator('ru', thin, { mode: 'prod', onMissing });

    expect(t.t('wallet.assets', { count: 1 })).toBe('1 asset');
    expect(reports.some((r) => r.kind === 'missing-plural-form' && r.category === 'one')).toBe(true);
  });
});

// ── Missing keys ────────────────────────────────────────────────────────────

describe('missing key policy', () => {
  it('falls back and reports in prod — never a blank UI', () => {
    const { reports, onMissing } = collect();
    const t = createTranslator('en', en, { mode: 'prod', onMissing });

    const rendered = t.tUnsafe('surface.that.was.never.keyed');

    expect(rendered).toBe('surface.that.was.never.keyed');
    expect(rendered.length).toBeGreaterThan(0);
    expect(reports).toEqual([{ kind: 'missing-key', key: 'surface.that.was.never.keyed', locale: 'en' }]);
  });

  it('treats an untranslated key as normal — English is served, not an exception', () => {
    const { reports, onMissing } = collect();
    const t = createTranslator('ru', ru, { mode: 'dev', onMissing });

    expect(t.t('wallet.deposit')).toBe('Deposit');
    expect(t.t('auth.login.title')).toBe('Войти');
    expect(reports).toEqual([{ kind: 'untranslated', key: 'wallet.deposit', locale: 'ru' }]);
    expect(t.hasOwn('auth.login.title')).toBe(true);
    expect(t.hasOwn('wallet.deposit')).toBe(false);
  });

  it('does not let a locale with no catalog pass itself off as translated', () => {
    // THE REGRESSION THIS LOCKS. `catalog` used to default to English, so this
    // translator resolved every key out of the English catalog as though it were
    // Arabic's own: `hasOwn` said true, no report ever fired, and coverage for a
    // language nobody has written a word of came back at 100%. The words on
    // screen were right; the instrument we would have measured by was lying.
    const { reports, onMissing } = collect();
    const t = createTranslator('ar', undefined, { mode: 'dev', onMissing });

    expect(t.hasCatalog).toBe(false);
    expect(t.hasOwn('wallet.deposit')).toBe(false);
    expect(reports[0]).toEqual({ kind: 'no-catalog', key: '', locale: 'ar' });

    // English is still served — a declared-but-empty locale must never blank a
    // screen or echo a key. Only the accounting changed.
    expect(t.t('wallet.deposit')).toBe('Deposit');
    expect(reports).toContainEqual({ kind: 'untranslated', key: 'wallet.deposit', locale: 'ar' });
  });

  it('does not mirror the layout of an RTL locale that is rendering English', () => {
    // `dir` used to follow the REQUESTED locale. Arabic has no catalog, so the
    // strings are English — and `dir: 'rtl'` around left-to-right words is a
    // defect a user sees on the first screen, not a subtle one.
    expect(isRtl('ar')).toBe(true);
    expect(hasCatalog('ar')).toBe(false);

    const t = createTranslator('ar', undefined, { mode: 'prod', onMissing: () => {} });
    expect(t.dir).toBe('ltr');
    expect(t.renderedLocale).toBe('en');
    // The requested locale is still readable — we did not silently rewrite it.
    expect(t.locale).toBe('ar');

    // The day a catalog lands, both flip back with no code change here. The
    // marker is ASCII on purpose — same as the `ar` fixture above, and this repo
    // does not carry invented translations even in a test.
    const withCatalog = createTranslator('ar', { 'wallet.deposit': 'AR-DEPOSIT' }, { mode: 'prod', onMissing: () => {} });
    expect(withCatalog.dir).toBe('rtl');
    expect(withCatalog.renderedLocale).toBe('ar');
  });

  it('defaults its mode from NODE_ENV', () => {
    const original = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(createTranslator('en', en).tUnsafe('never.keyed')).toBe('never.keyed');
      expect(warn).toHaveBeenCalledOnce();
      warn.mockRestore();

      process.env.NODE_ENV = 'development';
      expect(() => createTranslator('en', en).tUnsafe('never.keyed')).toThrow(MissingMessageError);
    } finally {
      process.env.NODE_ENV = original;
    }
  });
});

// ── Money ───────────────────────────────────────────────────────────────────

describe('formatMoney — decimal strings, never floats', () => {
  const LEDGER_PRECISION = '1234.123456789012345678';

  it('preserves all 18 decimal places the ledger carries', () => {
    expect(formatMoney(LEDGER_PRECISION, 'USD', 'en', { maxFractionDigits: 18 })).toBe('$1,234.123456789012345678');
  });

  // garden/no-number-money judges format.ts for every Number(), parseFloat(), parseInt() and new Number(), whatever the
  // value is called (tooling/lint/oxlint-plugin-garden/money-rules.js). Run strict: a disable comment for the rule counts
  // as a finding, so a float on money cannot be silenced from inside the formatter. Comments may name the hazard.
  const FORMAT = 'packages/i18n/src/format.ts';
  const NUMBER_MONEY = 'garden/no-number-money';

  it('contains no float conversion anywhere in its code, by the lint rule run strict', () => {
    const { files, checked } = countRule(NUMBER_MONEY, [FORMAT], { strict: true });
    expect(checked).toEqual([FORMAT]);
    expect(files).toEqual({});
  }, 60_000);

  it('the rule fails each float door in format.ts, a silenced one too, and not a comment naming it', () => {
    const off = ['oxlint', 'disable'].join('-');
    const planted = [
      '// parseFloat(x), Number(x) and parseInt(x) are the hazard this file never calls.',
      'export const a = (s: string) => parseFloat(s);',
      'export const b = (s: string) => parseInt(s, 10);',
      'export const c = (s: string) => Number(s);',
      'export const d = (s: string) => new Number(s);',
      'export const e = (s: string) => Number.parseFloat(s);',
      `// ${off}-next-line ${NUMBER_MONEY} -- planted: a silenced copy still counts`,
      'export const f = (s: string) => Number(s);',
      'export const ok = (s: string) => Number.isNaN(s);',
      '',
    ].join('\n');
    expect(countPlanted(NUMBER_MONEY, { [FORMAT]: planted }, { strict: true }).files).toEqual({ [FORMAT]: 6 });
  }, 60_000);

  it('converts no amount through a float on any formatting path', () => {
    // Comments may name the hazard. The code may not call it: `Number` survives only as its static guards
    // (`Number.isNaN`). Every float door is swapped for a counting one while each formatter runs.
    const calls: string[] = [];
    const real = { Number: globalThis.Number, parseFloat: globalThis.parseFloat, parseInt: globalThis.parseInt };
    const counted = (name: string, fn: (...args: never[]) => unknown) =>
      function (this: unknown, ...args: never[]) {
        calls.push(name);
        return fn.apply(this, args);
      };
    globalThis.Number = new Proxy(real.Number, {
      apply: (target, self, args) => (calls.push('Number()'), Reflect.apply(target, self, args)),
      construct: (target, args) => (calls.push('new Number()'), Reflect.construct(target, args)),
      get: (target, key) =>
        key === 'parseFloat' || key === 'parseInt' ? counted(`Number.${key}`, Reflect.get(target, key)) : Reflect.get(target, key),
    });
    globalThis.parseFloat = counted('parseFloat', real.parseFloat) as typeof parseFloat;
    globalThis.parseInt = counted('parseInt', real.parseInt) as typeof parseInt;
    const out: unknown[] = [];
    try {
      out.push(
        formatModule.formatMoney(LEDGER_PRECISION, 'USD', 'en', { maxFractionDigits: 18 }),
        formatModule.formatMoney('-1234.5', 'EUR', 'de'),
        formatModule.formatMoney('2.675', 'JPY', 'fr'),
        formatModule.formatMoneyToParts(LEDGER_PRECISION, 'KWD', 'en'),
        formatModule.formatNumber(LEDGER_PRECISION, 'en', { maxFractionDigits: 18 }),
        formatModule.formatNumber(1234.5, 'de'),
        formatModule.formatNumber(12345678901234567890n, 'en'),
        formatModule.formatNumberToParts('0.000000000000000001', 'en', { maxFractionDigits: 18 }),
        formatModule.formatCompact('1234567.891', 'en'),
        formatModule.formatCompactToParts('-98765.4321', 'fr'),
        formatModule.formatPercent('0.123456789012345678', 'en', { maxFractionDigits: 6 }),
        formatModule.formatPercent(0.5, 'de'),
        formatModule.formatPercentToParts('-0.0025', 'en'),
      );
    } finally {
      globalThis.Number = real.Number;
      globalThis.parseFloat = real.parseFloat;
      globalThis.parseInt = real.parseInt;
    }
    expect(calls, 'a formatter converted through a float').toEqual([]);
    expect(out[0]).toBe('$1,234.123456789012345678');
    expect(out[4]).toContain('123456789012345678');
  });

  it('rounds display precision half-up on the digit string, not through a float', () => {
    // (2.675).toFixed(2) === '2.67' because 2.675 is not representable. Ours is exact.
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

  it('follows each locale for grouping, separator and symbol placement', () => {
    expect(formatMoney('1234567.89', 'EUR', 'de')).toContain('1.234.567,89');
    expect(formatMoney('1234567.89', 'USD', 'en')).toBe('$1,234,567.89');
    expect(formatMoney('1234.5', 'USD', 'fr')).toMatch(/1[\s\u202f\u00a0]234,50/);
  });

  it('keeps the sign on a negative sub-unit amount, where BigInt has no -0', () => {
    expect(formatMoney('-0.5', 'USD', 'en')).toBe('-$0.50');
    expect(formatMoney('-1234.5', 'USD', 'en')).toBe('-$1,234.50');
    expect(formatMoney('-0.00', 'USD', 'en')).toBe('$0.00');
  });

  it('transliterates into the locale numbering system without losing a digit', () => {
    const rendered = formatMoney(LEDGER_PRECISION, 'USD', 'ar', { maxFractionDigits: 18 });
    const glyphs = Array.from({ length: 10 }, (_, d) => new Intl.NumberFormat(intlTagFor('ar')).format(d));
    const asciiDigits = [...rendered]
      .map((ch) => glyphs.indexOf(ch))
      .filter((i) => i >= 0)
      .join('');
    expect(asciiDigits).toBe('1234123456789012345678');
  });

  it('renders assets outside ISO 4217 with their ticker', () => {
    expect(formatMoney('1234.12345678', 'USDT', 'en')).toBe('1,234.12345678 USDT');
    expect(formatMoney('0.5', 'BTC', 'en')).toBe('0.5 BTC');
    expect(formatMoney('1234.5', 'USD', 'en', { display: 'none' })).toBe('1,234.50');
    expect(formatMoney('1234.5', 'USD', 'en', { display: 'code' })).toContain('USD');
  });

  it('refuses anything that is not a decimal string', () => {
    expect(() => formatMoney('1.2e3', 'USD', 'en')).toThrow(AmountFormatError);
    expect(() => formatMoney('', 'USD', 'en')).toThrow(AmountFormatError);
    expect(() => formatMoney('abc', 'USD', 'en')).toThrow(AmountFormatError);
  });
});

// ── Other formatters ────────────────────────────────────────────────────────

describe('formatNumber / formatPercent / dates', () => {
  it('keeps every digit of a decimal string by default', () => {
    expect(formatNumber('1234.123456789012345678', 'en')).toBe('1,234.123456789012345678');
    expect(formatNumber('1234.5', 'de')).toBe('1.234,5');
    expect(formatNumber(1234.5, 'en')).toBe('1,234.5');
    expect(formatNumber(9007199254740993n, 'en')).toBe('9,007,199,254,740,993');
  });

  it('shifts the decimal point for percentages instead of multiplying', () => {
    expect(formatPercent('0.0432', 'en')).toBe('4.32%');
    expect(formatPercent('0.123456789012345678', 'en', { maxFractionDigits: 16 })).toBe('12.3456789012345678%');
    expect(formatPercent('-0.05', 'en', { minFractionDigits: 2 })).toBe('-5.00%');
    expect(formatPercent('0.05', 'en', { signDisplay: true })).toBe('+5%');
    expect(formatPercent('0.05', 'tr')).toBe('%5');
  });
});

// ── Locales ─────────────────────────────────────────────────────────────────

describe('locale registry', () => {
  it('negotiates the closest supported locale', () => {
    expect(isSupportedLocale('pt-BR')).toBe(true);
    expect(isSupportedLocale('kl')).toBe(false);
    expect(negotiateLocale(['pt-PT', 'en'])).toBe('pt-BR');
    expect(negotiateLocale(['zh-TW'])).toBe('zh-Hant');
    expect(negotiateLocale(['zh-CN'])).toBe('zh-Hans');
    expect(negotiateLocale(['kl', 'xx'])).toBe('en');
    expect(negotiateLocale(['de-AT'])).toBe('de');
    expect(parseAcceptLanguage('fr-CH, fr;q=0.9, en;q=0.8, *;q=0.5')).toEqual(['fr-CH', 'fr', 'en', '*']);
    expect(negotiateLocale(parseAcceptLanguage('he-IL,he;q=0.9,en;q=0.4'))).toBe('he');
  });
});

// ── The catalog registry — declared vs written ──────────────────────────────

describe('catalog registry — what we declare vs what we have written', () => {
  it('resolves a catalog through locale aliases, and does not claim empty rows as written', () => {
    expect(catalogFor('en')).toBe(en);
    expect(hasCatalog('en')).toBe(true);
    expect(hasCatalog('es')).toBe(true);
    expect(hasCatalog('fr')).toBe(true);
    // Alias path: a browser sending `zh-CN` resolves to `zh-Hans`, which is
    // declared and empty — so hasCatalog is honest "no", while catalogFor
    // still returns the fallback row so $t never raw-keys.
    expect(hasCatalog('zh-CN')).toBe(false);
    expect(catalogFor('zh-CN')).toBeDefined();
    expect(Object.keys(catalogFor('zh-CN')!)).toEqual([]);
    // Not a locale we know at all.
    expect(hasCatalog('kl')).toBe(false);
    expect(catalogFor('kl')).toBeUndefined();
  });
});
