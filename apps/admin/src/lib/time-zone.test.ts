import { describe, expect, it } from 'vitest';
import { isoToZonedInput, zonedInputToIso, zonedWindowToIso } from './time-zone';


describe('a window typed across the autumn clock change (#9836)', () => {
  const zone = 'Europe/London';

  it('reads a repeated wall clock as its second occurrence when asked', () => {
    expect(zonedInputToIso('2026-10-25T01:30', zone, 'later')).toBe('2026-10-25T01:30:00.000Z');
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
    expect(zonedWindowToIso('2026-10-25T01:50', '2026-10-25T01:10', zone)).toEqual({
      startsAt: '2026-10-25T00:50:00.000Z',
      endsAt: '2026-10-25T01:10:00.000Z',
    });
    expect(zonedWindowToIso('2026-10-25T03:00', '2026-10-25T01:10', zone)).toEqual({
      startsAt: '2026-10-25T03:00:00.000Z',
      endsAt: '2026-10-25T00:10:00.000Z',
    });
    expect(zonedWindowToIso('2026-03-29T01:30', '2026-03-29T03:00', zone)).toEqual({
      startsAt: null,
      endsAt: '2026-03-29T02:00:00.000Z',
    });
  });
});
