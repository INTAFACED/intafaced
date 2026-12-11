import { describe, expect, it } from 'vitest';
import { nextScheduleTransition, TRADING_SCHEDULES } from './instruments.js';

/**
 * The schedule tests use fixed UTC instants and assert against the venue's local
 * clock, because that is the only way to prove the DST handling: the same
 * "17:00 New York" boundary is 21:00 UTC in January and 21:00 UTC... no — 22:00
 * UTC in January and 21:00 UTC in July. A test written in UTC offsets would
 * encode the bug it is meant to catch.
 */

// J-cex-spot-14 #6: the TEST session schedule is shut but for one minute a week, and always names its next opening.
describe('TEST_SUNDAY_MINUTE', () => {
  const schedule = TRADING_SCHEDULES['test-sunday-minute'];
  // The flip is reported at its own instant, not at the read's seconds past it.
  it('reports the exact instant it opens, whatever the seconds of the read', () => {
    expect(nextScheduleTransition(schedule, new Date('2026-11-21T23:59:37.123Z'))).toEqual({
      open: true,
      at: new Date('2026-11-22T00:00:00.000Z'),
    });
    expect(nextScheduleTransition(schedule, new Date('2026-11-22T00:00:30.000Z'))).toEqual({
      open: false,
      at: new Date('2026-11-22T00:01:00.000Z'),
    });
  });
});
