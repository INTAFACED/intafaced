import { expect, it } from 'vitest';
import { fitting } from './steps.ts';

const MINUTE = 60_000,
  DAY = 1440 * MINUTE,
  now = Date.UTC(2026, 11, 31);
const played = (daysAgo: number, minutes: number) => {
  const openedAt = now - daysAgo * DAY;
  return fitting({ openedAt, closedAt: openedAt + minutes * MINUTE }, now);
};
it('plays a trade back on candles the exchange still lists', () => {
  expect(played(1, 5)).toBe('1m');
  expect(played(1, 400)).toBe('5m');
  // The minutes of five weeks ago are gone, and so are the quarters of an hour of last winter.
  expect(played(36, 5)).toBe('15m');
  expect(played(300, 5)).toBe('4h');
  expect(played(300, 200 * 1440)).toBe('1w');
});
