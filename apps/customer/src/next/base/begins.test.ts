import { afterEach, expect, it } from 'vitest';
import { begins, daysBefore, hourDays } from './begins.ts';

const ZONE = process.env.TZ;
afterEach(() => {
  if (ZONE === undefined) delete process.env.TZ;
  else process.env.TZ = ZONE;
});
const iso = (at: number): string => new Date(at).toISOString().slice(0, 16);

// Catches: a "Today" that began at one fixed place's midnight for everybody, while Activity beside it began at the person's own.
it('begins a day at the person’s own midnight, wherever they are', () => {
  const now = Date.parse('2027-01-06T02:30:00Z');
  process.env.TZ = 'America/New_York';
  expect(iso(begins(now, 'day'))).toBe('2027-01-05T05:00');
  expect(iso(begins(now, 'week'))).toBe('2027-01-04T05:00');
  expect(iso(begins(now, 'year'))).toBe('2027-01-01T05:00');
  expect(hourDays(now, 2)).toMatchObject({ days: [begins(now, 'day'), Date.parse('2027-01-04T05:00:00Z')], zone: '' });
  process.env.TZ = 'Asia/Makassar';
  expect(iso(begins(now, 'day'))).toBe('2027-01-05T16:00');
});
it('counts a day with a changed clock as the 23 hours it has', () => {
  process.env.TZ = 'Europe/Berlin';
  const monday = Date.parse('2027-03-29T10:00:00Z');
  expect((begins(monday, 'day') - daysBefore(monday, 1)) / 3_600_000).toBe(23);
});
// Catches: a range of "today" that holds half an hour of yesterday.
it('uses the exchange’s days where midnight falls inside an hour, and says so', () => {
  process.env.TZ = 'Asia/Kolkata';
  const { days, week, lastWeek, zone } = hourDays(Date.parse('2027-01-06T02:30:00Z'), 2);
  expect([...days, week, lastWeek].map(iso)).toEqual(['2027-01-06T00:00', '2027-01-05T00:00', '2027-01-04T00:00', '2026-12-28T00:00']);
  expect(zone).toBe(' UTC');
});
