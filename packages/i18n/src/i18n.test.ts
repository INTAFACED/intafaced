import { describe, expect, it, beforeEach } from 'vitest';
import * as formatModule from './format.js';
import { countPlanted, countRule } from '../../../tooling/lint/count-rule.mjs';
import { resetMissingReportCache } from './t.js';




beforeEach(() => {
  resetMissingReportCache();
});





describe('formatMoney — decimal strings, never floats', () => {
  const LEDGER_PRECISION = '1234.123456789012345678';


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







});



