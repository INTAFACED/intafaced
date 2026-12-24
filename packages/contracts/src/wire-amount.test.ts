import { expect, it } from 'vitest';
import { signedAmountSchema, unsignedAmountSchema } from './wire-amount.js';

/** What an amount is, said once more in the plainest way: digits, perhaps a point with 1 to 18 digits after it, and less than 10^20. */
function asSaid(text: string): { sign: '-' | ''; nothing: boolean } | null {
  const m = /^(-?)(\d+)(?:\.(\d{1,18}))?$/.exec(text.trim());
  return m && BigInt(m[2]!) < 10n ** 20n ? { sign: m[1] as '-' | '', nothing: !/[1-9]/.test(`${m[2]}${m[3] ?? ''}`) } : null;
}
function same(text: string): void {
  const is = asSaid(text);
  expect([text, signedAmountSchema.safeParse(text).success]).toEqual([text, is !== null]);
  expect([text, unsignedAmountSchema.safeParse(text).success]).toEqual([text, is !== null && (is.sign === '' || is.nothing)]);
}

// Catches: an amount of another form, or too large to be exact, taken for a right one because most amounts are read by a shorter way.
it('takes the same amounts by the short way as by the long one', () => {
  const nines = '9'.repeat(20);
  for (const text of ['', '-', '.', '-.', '0', '-0', '-0.0', '-0.000000000000000001', '1', '-1', '01', '1.', '.5', '-.5', '1.5', '1..5', '1.5.1', '--1', '+1', '1-', '1e3', '0x1', '1,5', '1 5', ' 1', '1 ', '\t-0.5\n', '１', '١', nines, `-${nines}`, `1${'0'.repeat(20)}`, `0${nines}`, `000${nines}`, `${nines}.${'9'.repeat(18)}`, `1.${'0'.repeat(17)}1`, `1.${'0'.repeat(18)}1`, `0.${'1'.repeat(19)}`, 'NaN', 'Infinity', 'null']) same(text); // prettier-ignore
  let seed = 11;
  const dice = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  const signs = '0000123456789..- e';
  for (let i = 0; i < 5_000; i++) same(Array.from({ length: dice(26) }, () => signs[dice(signs.length)]).join(''));
  for (let i = 0; i < 5_000; i++)
    same(`${dice(3) ? '' : '-'}${dice(10 ** dice(9))}${dice(3) ? `.${String(dice(10 ** 9)).padStart(1 + dice(19), '0')}` : ''}`);
});
