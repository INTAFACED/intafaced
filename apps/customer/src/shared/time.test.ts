import { describe, expect, it } from 'vitest';
import { clockTime, dayDate, dayHeading, dayIn, monthHeading, rowTime, stamp, utcDay, weekdayLong } from './time';

const NOW = Date.parse('2026-12-13T06:30:00Z');

describe('one way to write a date and a time (#15595)', () => {
  // Catches: a stamp that drops Today/Yesterday, the 24-hour clock or the chosen zone, or reads the day in the device's zone, so one panel shows two date styles; strings in and out, so types and lint pass it.
  it('writes a time today, yesterday, this year and before in the chosen zone, in the forms the design draws', () => {
    expect(stamp('2026-12-13T06:04:00Z', 'UTC+8', NOW)).toBe('Today, 14:04 UTC+8');
    expect(stamp('2026-12-12T13:47:00Z', 'UTC+8', NOW)).toBe('Yesterday, 21:47 UTC+8');
    expect(stamp('2026-12-09T00:00:00Z', 'UTC+8', NOW)).toBe('9 Dec, 08:00 UTC+8');
    expect(stamp('2025-12-09T00:00:00Z', 'UTC', NOW)).toBe('9 Dec 2025, 00:00 UTC');
    expect(stamp(Date.parse('2026-12-13T06:04:47Z'), 'UTC', NOW, true)).toBe('Today, 06:04:47 UTC');
    expect(stamp('2026-12-12T23:30:00Z', 'UTC', NOW)).toBe('Yesterday, 23:30 UTC');
    expect(stamp('2026-12-12T23:30:00Z', 'UTC+8', NOW)).toBe('Today, 07:30 UTC+8');
    expect(stamp('not a time', 'UTC', NOW)).toBe('—');
  });

  // Catches: a table row's time that spells out Today, or a time on another day in the chosen zone that reads as today's.
  it('writes a row’s time as the clock alone today, and with its day before', () => {
    expect(rowTime('2026-12-13T06:04:47Z', 'UTC', NOW)).toBe('06:04:47 UTC');
    expect(rowTime('2026-12-12T23:30:09Z', 'UTC+8', NOW)).toBe('07:30:09 UTC+8');
    expect(rowTime('2026-12-12T23:30:09Z', 'UTC', NOW)).toBe('12 Dec, 23:30 UTC');
    expect(rowTime('2025-12-09T08:00:05Z', 'UTC', NOW)).toBe('9 Dec 2025, 08:00 UTC');
    expect(rowTime('not a time', 'UTC', NOW)).toBe('—');
  });

  // Catches: a calendar day moved by a zone (13 Nov shown as 12 Nov) or a clock, day or month written in a second style; strings in and out, so types and lint pass it.
  it('writes a clock, a day, a heading and a month one way, and never moves a calendar day by a zone', () => {
    expect(clockTime('2026-12-13T06:36:00Z', 'UTC+8')).toBe('14:36 UTC+8');
    expect(clockTime('2026-12-13T06:36:05Z', 'UTC', { seconds: true, bare: true })).toBe('06:36:05');
    expect(dayDate('2026-12-09T00:00:00Z', 'UTC', NOW)).toBe('9 Dec');
    expect(dayDate('2026-11-13', 'UTC+8', NOW, { year: true })).toBe('13 Nov 2026');
    expect(stamp('2026-11-13', 'UTC+8', NOW)).toBe('13 Nov');
    expect(dayHeading('2026-12-09T00:00:00Z', 'UTC', NOW)).toBe('9 December');
    expect(monthHeading('2026-12')).toBe('December 2026');
    expect(weekdayLong('2026-12-13T23:30:00Z', 'UTC')).toBe('Sunday');
    expect(weekdayLong('2026-12-13T23:30:00Z', 'UTC+8')).toBe('Monday');
    expect(dayIn('2026-12-12T23:30:00Z', 'UTC+8')).toBe('2026-12-13');
    expect(utcDay(NOW)).toBe('2026-12-13');
  });
});
