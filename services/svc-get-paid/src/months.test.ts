import { expect, it } from 'vitest';
import { monthsFrom } from './months.js';

const at = (iso: string): bigint => BigInt(Date.parse(iso) / 1000);
const days = (start: string, count: number) =>
  monthsFrom(at(start), 'month', { count, first: true }).map(({ from }) => new Date(Number(from) * 1000).toISOString().slice(0, 16));

// Catches: a month that is left out or charged twice, because it has no 31st.
it('a month that begins on its last day goes on at the last day of each, and each one begins where the one before it ends', () => {
  expect(days('2027-01-31T10:30:00Z', 4)).toEqual(['2027-01-31T10:30', '2027-02-28T10:30', '2027-03-31T10:30', '2027-04-30T10:30']);
  expect(days('2028-01-30T00:00:00Z', 3)).toEqual(['2028-01-30T00:00', '2028-02-29T00:00', '2028-03-30T00:00']);
  expect(days('2027-12-31T23:59:00Z', 3)).toEqual(['2027-12-31T23:59', '2028-01-31T23:59', '2028-02-29T23:59']);
  const months = monthsFrom(at('2027-01-31T10:30:00Z'), 'month', { count: 12, first: true });
  months.slice(1).forEach((m, i) => expect(m.from).toBe(months[i]?.until));
});
