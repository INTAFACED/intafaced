// The account panel's 3M, YTD and 1Y, cut from the venue's whole history only where its points show them truly.
import { describe, expect, it } from 'vitest';
import { cutRange, LEAST_POINTS } from './account-ranges';

const NOW = new Date('2026-12-03T12:00:00Z');
const DAY = 86_400_000;
/** One point every `days` days, from `from` days ago to now. */
const every = (days: number, from: number) =>
  Array.from({ length: Math.floor(from / days) + 1 }, (_, i) => ({
    at: new Date(NOW.getTime() - from * DAY + i * days * DAY).toISOString(),
  }));

describe("the account's ranges", () => {
  it("are the history's own points from the range's first day on", () => {
    const history = every(3, 600);
    expect(cutRange(history, '3M', NOW)![0]!.at.slice(0, 10)).toBe('2026-09-04');
    expect(cutRange(history, 'YTD', NOW)![0]!.at.slice(0, 4)).toBe('2026');
    expect(cutRange(history, '1Y', NOW)!.at(-1)).toEqual(history.at(-1));
  });

  it('are left out where the history starts after the range does, or its points are too far apart', () => {
    expect(cutRange(every(1, 60), '3M', NOW)).toBeNull();
    expect(cutRange(every(1, 200), '3M', NOW)).not.toBeNull();
    expect(cutRange(every(1, 200), '1Y', NOW)).toBeNull();
    expect(cutRange(every(7, 700), '3M', NOW)).toBeNull();
    expect(cutRange(every(7, 700), '1Y', NOW)!.length).toBeGreaterThanOrEqual(LEAST_POINTS);
    expect(cutRange([], '1Y', NOW)).toBeNull();
  });

  it("three months before a month's last day is the earlier month's last day", () => {
    const may = new Date('2026-05-31T12:00:00Z');
    expect(cutRange(every(1, 900), '3M', may)![0]!.at.slice(0, 10)).toBe('2026-02-28');
  });

  it('that the venue publishes itself are its history whole', () => {
    const two = every(1, 1);
    for (const range of ['1D', '1W', '1M', 'ALL'] as const) expect(cutRange(two, range, NOW)).toBe(two);
  });
});
