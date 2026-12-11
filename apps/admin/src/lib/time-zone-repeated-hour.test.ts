import { describe, expect, it } from 'vitest';
import { isoToZonedInput, zonedInputToIso } from './time-zone';

describe('a wall clock the autumn clock change repeats (#9836)', () => {
  it('reads as its first occurrence, like Temporal’s "compatible"', () => {
    // 01:30 on 25 October 2026 happens twice in London: 00:30Z (summer time) and 01:30Z (winter time).
    expect(zonedInputToIso('2026-10-25T01:30', 'Europe/London')).toBe('2026-10-25T00:30:00.000Z');
    // Berlin's repeated hour is 02:00–02:59 local.
    expect(zonedInputToIso('2026-10-25T02:15', 'Europe/Berlin')).toBe('2026-10-25T00:15:00.000Z');
  });

  it('round-trips an instant in the first pass of the repeated hour', () => {
    const startsAt = '2026-10-25T00:30:00.000Z';
    expect(zonedInputToIso(isoToZonedInput(startsAt, 'Europe/London'), 'Europe/London')).toBe(startsAt);
  });
});
