import { describe, expect, it } from 'vitest';
import { dates } from './dates';

const NOW = Date.parse('2026-12-13T06:30:00Z');

describe('unified data/dates.ts formatter (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: competing date formats (ISO UTC slices, 12-hour AM/PM clocks, or zone-shifted calendar days) drifting across screens; strings in and out, so types and lint pass them.
  it('writes relative stamps, dates, full dates, and clocks in the chosen zone (project-state decision PR #4930, project-state decision PR #4936)', () => {
    expect(dates.stamp('2026-12-13T06:32:00Z', 'UTC+8', NOW)).toBe('Today, 14:32 UTC+8');
    expect(dates.stamp('2026-12-12T13:47:00Z', 'UTC+8', NOW)).toBe('Yesterday, 21:47 UTC+8');
    expect(dates.stamp('2026-12-09T00:00:00Z', 'UTC+8', NOW)).toBe('9 Dec, 08:00 UTC+8');
    expect(dates.stamp('2025-12-09T00:00:00Z', 'UTC', NOW)).toBe('9 Dec 2025, 00:00 UTC');
    expect(dates.stamp('2026-12-13T06:04:47Z', 'UTC', NOW, true)).toBe('Today, 06:04:47 UTC');
    expect(dates.day('2026-12-09T00:00:00Z', 'UTC', NOW)).toBe('9 Dec');
    expect(dates.fullDay('2026-12-09T00:00:00Z', 'UTC', NOW)).toBe('9 Dec 2026');
    expect(dates.fullDay('2026-11-13', 'UTC+8', NOW)).toBe('13 Nov 2026');
    expect(dates.dayHeading('2026-12-09T00:00:00Z', 'UTC', NOW)).toBe('9 December');
    expect(dates.monthHeading('2026-12')).toBe('December 2026');
    expect(dates.stamp('not-a-date', 'UTC', NOW)).toBe('—');
  });

  // Catches: a clock rendered without its timezone label or with a duplicate zone suffix when showing a live clock reading; both are plain strings, so types and lint pass them.
  it('writes a clock with its timezone label and never duplicates the zone suffix (project-state decision PR #4930, project-state decision PR #4936)', () => {
    expect(dates.clock('2026-12-13T06:36:00Z', 'UTC+8')).toBe('14:36 UTC+8');
    expect(dates.clock('2026-12-13T06:36:05Z', 'UTC', { seconds: true, bare: true })).toBe('06:36:05');
    expect(dates.clockWithZone('2026-12-13T06:36:00Z', 'UTC+8')).toBe('14:36 UTC+8');
    expect(dates.clockWithZone('2026-12-13T06:36:00Z', 'UTC')).toBe('06:36 UTC');
    expect(dates.clockWithZone('2026-12-13T06:36:00Z', 'device')).toMatch(/^\d{2}:\d{2} \S+$/);
    expect(dates.clockWithZone('invalid', 'UTC')).toBe('—');
  });
});
