import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DECIMALS, MoneyError, div, formatAmount, mul, mulBps, parseAmount, proRata, sub } from './money.js';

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
  it('adds and subtracts exactly', () => {
    expect(formatAmount(sub(parseAmount('1'), parseAmount('0.000000000000000001')))).toBe('0.999999999999999999');
  });

  it('multiplies with explicit rounding', () => {
    // 3 × 0.333333333333333333 = 0.999999999999999999
    expect(formatAmount(mul(parseAmount('3'), parseAmount('0.333333333333333333')))).toBe('0.999999999999999999');
  });

  it('honours the rounding mode on division', () => {
    expect(formatAmount(div(parseAmount('1'), parseAmount('3'), 'floor'))).toBe('0.333333333333333333');
    expect(formatAmount(div(parseAmount('1'), parseAmount('3'), 'ceil'))).toBe('0.333333333333333334');
  });

  it('floors toward negative infinity and ceils toward positive infinity', () => {
    expect(formatAmount(div(parseAmount('-1'), parseAmount('3'), 'floor'))).toBe('-0.333333333333333334');
    expect(formatAmount(div(parseAmount('-1'), parseAmount('3'), 'ceil'))).toBe('-0.333333333333333333');
  });

  it('refuses division by zero', () => {
    expect(() => div(parseAmount('1'), parseAmount('0'))).toThrow(MoneyError);
  });
});

describe('fees (bps)', () => {
  it('applies a basis-point rate', () => {
    // 10 bps of 1000 = 1
    expect(formatAmount(mulBps(parseAmount('1000'), 10))).toBe('1');
  });

  it('rounds fees up by default, so a fee is never silently zero', () => {
    expect(formatAmount(mulBps(parseAmount('0.000000000000000001'), 1))).toBe('0.000000000000000001');
  });

  it('rounds down when explicitly crediting a user', () => {
    expect(formatAmount(mulBps(parseAmount('0.000000000000000001'), 1, 'floor'))).toBe('0');
  });

  it('rejects a negative or fractional bps', () => {
    expect(() => mulBps(parseAmount('100'), -1)).toThrow(MoneyError);
    expect(() => mulBps(parseAmount('100'), 1.5)).toThrow(MoneyError);
  });
});

describe('proRata — distributions must sum back exactly', () => {
  it('weights proportionally', () => {
    const shares = proRata(parseAmount('90'), [parseAmount('1'), parseAmount('2')]);
    expect(shares.map(formatAmount)).toEqual(['30', '60']);
  });
});

describe('no IEEE-754 money', () => {
  function walk(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return walk(path);
      return entry.name.endsWith('.ts') ? [path] : [];
    });
  }

  it('source and tests never coerce amounts through JS Number', () => {
    const root = fileURLToPath(new URL('.', import.meta.url));
    const forbidden = [/parseFloat\s*\(/, /parseInt\s*\(/, /(?<![.\w])Number\s*\(/];
    for (const file of walk(root)) {
      const code = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      for (const pattern of forbidden) {
        expect(code, `${file} ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
