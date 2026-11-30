import { describe, expect, it } from 'vitest';
import { formatInZone, isoToZonedInput, zonedInputToIso, zonedWindowToIso } from './time-zone';

describe('times in a founder’s own time zone', () => {
  it('reads a typed wall clock in the zone, both sides of a clock change', () => {
    expect(zonedInputToIso('2026-10-24T12:00', 'Europe/Berlin')).toBe('2026-10-24T10:00:00.000Z');
    expect(zonedInputToIso('2026-10-26T12:00', 'Europe/Berlin')).toBe('2026-10-26T11:00:00.000Z');
    expect(zonedInputToIso('2026-10-24T12:00', 'UTC')).toBe('2026-10-24T12:00:00.000Z');
    expect(zonedInputToIso('2026-10-24T12:00', 'Asia/Kolkata')).toBe('2026-10-24T06:30:00.000Z');
  });

  it('round-trips an instant through the input', () => {
    for (const tz of ['Europe/Berlin', 'America/New_York', 'Asia/Dubai', 'UTC']) {
      const input = isoToZonedInput('2026-10-24T10:15:00.000Z', tz);
      expect(zonedInputToIso(input, tz)).toBe('2026-10-24T10:15:00.000Z');
    }
  });

  it('prints the zone with the time, and never the raw text of a bad value', () => {
    expect(formatInZone('2026-10-24T10:00:00.000Z', 'Europe/Berlin')).toBe('24 Oct 2026, 12:00 (Europe/Berlin)');
    expect(formatInZone('not a time', 'UTC')).toBe('unknown time');
    expect(zonedInputToIso('24/10/2026 12:00', 'UTC')).toBeNull();
    expect(zonedInputToIso('2026-10-24T12:00', 'Mars/Olympus')).toBeNull();
    expect(zonedInputToIso('2026-02-30T12:00', 'UTC')).toBeNull();
    expect(zonedInputToIso('2026-10-24T24:00', 'UTC')).toBeNull();
    expect(zonedInputToIso('2026-10-24T12:60', 'UTC')).toBeNull();
    // 02:30 on 29 March 2026 does not happen in Berlin: the clocks go from 02:00 to 03:00.
    expect(zonedInputToIso('2026-03-29T02:30', 'Europe/Berlin')).toBeNull();
  });
});

describe('a window typed across the autumn clock change (#9836)', () => {
  // 01:30 on 25 October 2026 happens twice in London: 00:30Z (summer time) and 01:30Z (winter time).
  const zone = 'Europe/London';

  it('reads a repeated wall clock as its first occurrence, like Temporal’s "compatible"', () => {
    expect(zonedInputToIso('2026-10-25T01:30', zone)).toBe('2026-10-25T00:30:00.000Z');
    expect(zonedInputToIso('2026-10-25T01:30', zone, 'later')).toBe('2026-10-25T01:30:00.000Z');
    // Berlin's repeated hour is 02:00–02:59 local.
    expect(zonedInputToIso('2026-10-25T02:15', 'Europe/Berlin')).toBe('2026-10-25T00:15:00.000Z');
    expect(zonedInputToIso('2026-10-25T02:15', 'Europe/Berlin', 'later')).toBe('2026-10-25T01:15:00.000Z');
  });

  it('keeps the announcement form’s default "this minute, for an hour" one hour long', () => {
    const startsAt = '2026-10-25T00:30:00.000Z';
    const endsAt = '2026-10-25T01:30:00.000Z';
    const typed = [isoToZonedInput(startsAt, zone), isoToZonedInput(endsAt, zone)] as const;
    expect(typed).toEqual(['2026-10-25T01:30', '2026-10-25T01:30']);
    expect(zonedWindowToIso(typed[0], typed[1], zone)).toEqual({ startsAt, endsAt });
  });

  it('reads both ends of a window inside the repeated hour as the first pass, and refuses what names no instant', () => {
    expect(zonedWindowToIso('2026-10-25T01:10', '2026-10-25T01:50', zone)).toEqual({
      startsAt: '2026-10-25T00:10:00.000Z',
      endsAt: '2026-10-25T00:50:00.000Z',
    });
    // An end that only comes after the start on the second pass is read on the second pass.
    expect(zonedWindowToIso('2026-10-25T01:50', '2026-10-25T01:10', zone)).toEqual({
      startsAt: '2026-10-25T00:50:00.000Z',
      endsAt: '2026-10-25T01:10:00.000Z',
    });
    // An end before the start on both passes stays before it: the form's own check names it.
    expect(zonedWindowToIso('2026-10-25T03:00', '2026-10-25T01:10', zone)).toEqual({
      startsAt: '2026-10-25T03:00:00.000Z',
      endsAt: '2026-10-25T01:10:00.000Z',
    });
    expect(zonedWindowToIso('2026-03-29T01:30', '2026-03-29T03:00', zone)).toEqual({
      startsAt: null,
      endsAt: '2026-03-29T02:00:00.000Z',
    });
  });
});
