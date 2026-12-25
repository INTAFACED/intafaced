import { describe, expect, it } from 'vitest';
import { money, percent } from '../../base/format.ts';
import { brief, dollars, pct, plain } from './figures.ts';

describe('figures of the sheet', () => {
  // Catches: one amount written two ways, a cent apart, because the float behind 0.415 lies just under the half
  // (project-state#5647); both ways are valid text, so types and lint can't tell.
  it('rounds a half up, as every exact amount in the app does', () => {
    expect(dollars(-0.415)).toBe('−$0.42');
    expect(dollars(1.005)).toBe('$1.01');
    for (const a of ['0.415', '1.005', '2.675', '8.345', '1234.565', '0.004', '1234567.895'])
      expect(dollars(Number(a))).toBe(`$${money(a)}`);
  });

  // Catches: a loss shown on an amount that reads as nothing.
  it('gives no sign to what reads as zero', () => {
    expect(dollars(-0.001)).toBe('$0.00');
    expect(pct(-0.00001)).toBe('0.00%');
  });

  // Catches: a share multiplied by 100 as a float, which moves it off the half before it is rounded (project-state#5647).
  it('rounds a percentage from the share itself', () => {
    expect(pct(0.00145, 2)).toBe('+0.15%');
    expect(pct(-0.00415, 2)).toBe('−0.42%');
    for (const a of ['0.00145', '-0.00415', '0.01005', '-0.28285', '12.34565']) expect(pct(Number(a))).toBe(percent(a));
  });

  // Catches: an amount that JavaScript writes as 1e-7 or 1e+21 stopping the page, or read as 1.
  it('reads a number written with an exponent', () => {
    expect(dollars(1e-7, 2)).toBe('$0.00');
    expect(plain(1e-7, 7)).toBe('0.0000001');
    expect(plain(5e-324, 2)).toBe('0.00');
    expect(plain(0.00012345678901234567, 6)).toBe('0.000123');
    expect(plain(1e21, 0)).toBe('1,000,000,000,000,000,000,000');
    expect(plain(1.25e21, 1)).toBe('1,250,000,000,000,000,000,000.0');
  });

  // Catches: an amount that could not be worked out shown as $0.00, as if it were known.
  it('never draws what is no number as zero', () => {
    for (const n of [NaN, Infinity, -Infinity]) for (const s of [plain(n, 2), dollars(n), pct(n), brief(n)]) expect(s).not.toMatch(/\d/);
  });
});
