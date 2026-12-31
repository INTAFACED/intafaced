import { expect, it } from 'vitest';
import { abs, cmp, div, round, sign } from './dec.ts';
import { money, price, short, size } from './format.ts';

/** The long way: round, look at the sign, round what is left of it, and set the thousands apart. */
function written(a: string, count: number, plus: boolean): string {
  const [whole = '0', frac = ''] = round(abs(a), count, 'half-up').split('.'),
    is = sign(round(a, count, 'half-up'));
  return (is < 0 ? '−' : is > 0 && plus ? '+' : '') + whole.replace(/\B(?=(\d{3})+$)/g, ',') + (count ? `.${frac.padEnd(count, '0')}` : '');
}

/** The first unit in which at most three figures stand before the point. */
function shortly(a: string): string {
  const units = [
    ['1', ''],
    ['1000', 'K'],
    ['1000000', 'M'],
    ['1000000000', 'B'],
    ['1000000000000', 'T'],
  ] as const;
  for (const [unit, name] of units) {
    const v = div(a, unit, 'half-up');
    for (const [count, below] of [
      [2, '10'],
      [1, '100'],
      [0, '1000'],
    ] as const)
      if (cmp(abs(round(v, count, 'half-up')), below) < 0) return written(v, name ? count : Math.min(2, count * 2), false) + name;
  }
  return `${written(div(a, '1000000000000', 'half-up'), 0, false)}T`;
}

// Catches: an amount written a digit off, without its thousands or with a sign on what reads as zero, on every screen at once.
it('writes each amount exactly as rounding it by hand does', () => {
  let seed = 20261227;
  const next = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below,
    figures = (many: number): string => Array.from({ length: many }, () => next(10)).join('');
  const amounts = [
    '0',
    '-0',
    '0.5',
    '-0.5',
    '0.005',
    '-0.005',
    '0.004',
    '-0.004',
    '999.995',
    '-999.995',
    '999999.9999',
    '1000',
    '0001.50',
    ' 7 ',
  ];
  for (let i = 0; i < 4_000; i++)
    amounts.push(`${next(2) ? '-' : ''}${figures(1 + next(13))}${next(5) ? `.${figures(1 + next(18))}` : ''}`);
  for (const a of [...amounts, '9.995', '9.994', '99.95', '999.5', '999.4999', '9994999', '999500000000', '-999.5'])
    expect(short(a), a).toBe(shortly(a));
  for (const a of amounts)
    for (const count of [0, 2, next(19)])
      for (const plus of [true, false]) expect(money(a, { places: count, plus }), `${a} to ${count}`).toBe(written(a, count, plus));
  expect(price('45312', '0.1')).toBe('45,312.0');
  expect(price('45312', '10')).toBe('45,312');
  expect(size('0.25', '0.00001')).toBe('0.25000');
  for (const bad of ['', '1,000', '1e3', '.5', 'NaN', `0.${'1'.repeat(19)}`]) expect(() => money(bad)).toThrow();
});
