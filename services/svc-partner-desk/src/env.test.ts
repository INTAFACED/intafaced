import { expect, it } from 'vitest';
import { SMALLEST_SHARE, readEnv } from './env.js';

const start = (share: string, appEnv = 'dev') =>
  readEnv({ APP_ENV: appEnv, DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none', DATABASE_POOL_MAX: '1', VENUE_WEIGHT_PER_MINUTE: share })
    .VENUE_WEIGHT_PER_MINUTE;

it('a share too small for certainty about a lost order: the service does not start, and says what it needs', () => {
  for (const share of [1, 200, SMALLEST_SHARE - 1])
    expect(() => start(String(share))).toThrow(
      `VENUE_WEIGHT_PER_MINUTE: ${share} points a minute are too few: it takes at least ${SMALLEST_SHARE} to be certain`,
    );
  expect(start(String(SMALLEST_SHARE))).toBe(SMALLEST_SHARE);
  // Blank starts, and every question is refused by its name. The tests may measure smaller ones.
  expect(start('')).toBeUndefined();
  expect(start('300', 'test')).toBe(300);
});
