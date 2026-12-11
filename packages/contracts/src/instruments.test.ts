import { describe, expect, it } from 'vitest';
import { nextScheduleTransition, TRADING_SCHEDULES } from './instruments.js';











describe('TEST_SUNDAY_MINUTE', () => {
  const schedule = TRADING_SCHEDULES['test-sunday-minute'];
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
