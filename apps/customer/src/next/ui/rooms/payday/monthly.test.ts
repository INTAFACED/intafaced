import { expect, it } from 'vitest';
import { monthLater, onThe } from './monthly.ts';

const at = (iso: string) => Date.parse(iso),
  later = (iso: string, zone: string, months = 1) => new Date(monthLater(at(iso), zone, months)).toISOString();

// Catches: a rent that slides to the 28th for good after one February.
it('keeps the day of the first one, and a shorter month has its last day', () => {
  expect(later('2027-01-31T09:00:00Z', 'UTC')).toBe('2027-02-28T09:00:00.000Z');
  expect(later('2027-01-31T09:00:00Z', 'UTC', 2)).toBe('2027-03-31T09:00:00.000Z');
  expect(later('2028-01-31T09:00:00Z', 'UTC')).toBe('2028-02-29T09:00:00.000Z');
  expect(later('2027-12-15T09:00:00Z', 'UTC')).toBe('2028-01-15T09:00:00.000Z');
});
// Catches: the day of the month counted in UTC for somebody whose day began hours earlier.
it('counts the day in the zone it was chosen in', () => {
  // 07:00 on the 31st in Bali is still the 30th in UTC.
  expect(later('2027-01-30T23:00:00Z', 'Asia/Makassar')).toBe('2027-02-27T23:00:00.000Z');
});
it('stays at the same time on the clock when the clocks change', () => {
  expect(later('2027-03-15T08:00:00Z', 'Europe/Berlin')).toBe('2027-04-15T07:00:00.000Z');
  // 02:30 on 28 March 2027 doesn't exist there: it moves on by the hour that is missing.
  expect(later('2027-02-28T01:30:00Z', 'Europe/Berlin')).toBe('2027-03-28T01:30:00.000Z');
  // 02:30 on 31 October 2027 comes twice: the later one.
  expect(later('2027-08-31T00:30:00Z', 'Europe/Berlin', 2)).toBe('2027-10-31T01:30:00.000Z');
});
it('says what becomes of a day that a month doesn’t have', () => {
  expect([1, 2, 3, 11, 22, 28].map(onThe).join(' | ')).toBe(
    'On the 1st of every month | On the 2nd of every month | On the 3rd of every month | On the 11th of every month | On the 22nd of every month | On the 28th of every month',
  );
  expect(onThe(31)).toBe('On the 31st, or the last day of shorter months');
});
