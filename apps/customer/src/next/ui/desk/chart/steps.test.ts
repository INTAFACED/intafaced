import { expect, it } from 'vitest';
import { noiseWords } from './noise.ts';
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

it('names the open the move was measured from and uses only the candles available', () => {
  expect(noiseWords('ETH', '1d', 'down', { hits: 0, of: 43 }, '5% or more')).toBe(
    'ETH never fell 5% or more from the daily open in the last 43 days',
  );
  expect(noiseWords('BTC', '4h', 'up', { hits: 3, of: 20 })).toBe(
    'BTC rose this far from the 4-hour open in 3 of the last 20 4-hour candles',
  );
  expect(noiseWords('BTC', '1w', 'down', { hits: 1, of: 1 })).toBe('BTC fell this far from the weekly open in the last week');
});
