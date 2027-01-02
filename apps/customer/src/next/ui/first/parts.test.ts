import { expect, it } from 'vitest';
import { add, round, sub, abs, cmp } from '../../base/dec.ts';
import { centsOf } from '../../base/cents.ts';
import { splitCents } from './parts.ts';

it('keeps all four projected coin values and the two dollar rows equal to their combined value', () => {
  const rows = ['91.356', '10.738', '10.547', '0.719', '9320.1', '1.01'];
  expect(add(...rows.map((v) => round(v, 2, 'half-up')))).toBe('9434.48');
  const shown = centsOf(rows);
  expect(add(...shown)).toBe('9434.47');
  expect(add(...shown)).toBe(round(add(...rows), 2, 'half-up'));
  expect(shown.slice(-2)).toEqual(['9320.1', '1.01']);
});

it('allocates the rounded account change to the two visible parts, including the two reported losses', () => {
  for (const [trades, coins, change] of [
    ['-284.954', '-6040.514', '-6325.47'],
    ['-416.196', '-0.007', '-416.2'],
    ['12345678900123456789.999', '-12345678900123456790.004', '-0.01'],
    ['0.005', '-0.005', '0'],
  ] as const) {
    const parts = splitCents(trades, coins);
    expect(parts.change).toBe(change);
    expect(add(parts.trades, parts.coins)).toBe(change);
  }
});
it('conserves every cent across signs and half-cent boundaries without reversing a gain or loss', () => {
  for (const a of ['0', '0.001', '0.0049', '0.005', '0.0051', '0.008', '-0.001', '-0.005', '-0.008', '-125.945', '3.805']) {
    for (const b of ['0.004', '0.005', '0.006', '-0.004', '-0.005', '-0.006', '-2.99', '0', '96511.0099']) {
      const s = splitCents(a, b);
      expect(add(s.trades, s.coins)).toBe(round(add(a, b), 2, 'half-up'));
      for (const [raw, shown] of [
        [a, s.trades],
        [b, s.coins],
      ] as const) {
        expect(round(shown, 2, 'half-up')).toBe(shown);
        expect(cmp(abs(sub(raw, shown)), '0.01')).toBeLessThan(0);
        expect(cmp(raw, '0') * cmp(shown, '0')).toBeGreaterThanOrEqual(0);
      }
    }
  }
});
