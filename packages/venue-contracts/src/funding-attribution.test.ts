import { describe, expect, it } from 'vitest';
import { dailyHourlyMarks, fundingMatchesTrade, fundingUnclear } from './funding-attribution.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const day1 = Date.parse('2026-11-10T00:00:00.000Z');
const day2 = day1 + DAY;
const day5 = day1 + 4 * DAY;
const utc = (iso: string) => Date.parse(iso);

// Catches: off-by-one UTC hourly mark counts or ambiguous daily funding attributed to the wrong trade.
describe('daily-aggregated funding attribution', () => {
  it('counts UTC hourly marks (00:00..23:00) strictly after openedAt and at-or-before closedAt', () => {
    expect(dailyHourlyMarks(day1, utc('2026-11-10T16:29:00.000Z'), Number.POSITIVE_INFINITY)).toBe(7);
    expect(dailyHourlyMarks(day2, utc('2026-11-10T16:29:00.000Z'), utc('2026-11-14T16:10:00.000Z'))).toBe(24);
    expect(dailyHourlyMarks(day5, utc('2026-11-10T16:29:00.000Z'), utc('2026-11-14T16:10:00.000Z'))).toBe(17);
    expect(dailyHourlyMarks(day1, utc('2026-11-10T00:00:00.000Z'), Number.POSITIVE_INFINITY)).toBe(23);
    expect(dailyHourlyMarks(day1, utc('2026-11-10T10:15:00.000Z'), utc('2026-11-10T16:10:00.000Z'))).toBe(6);
    expect(dailyHourlyMarks(day1, utc('2026-11-10T23:30:00.000Z'), Number.POSITIVE_INFINITY)).toBe(0);
    expect(dailyHourlyMarks(day5, utc('2026-11-10T16:29:00.000Z'), utc('2026-11-14T00:00:00.000Z'))).toBe(1);
  });

  it('attributes daily rows only on exact sample match with no competing same-side trade on that UTC day', () => {
    const trade = { side: 'long' as const, openedAt: utc('2026-11-10T16:29:00.000Z'), closedAt: utc('2026-11-14T16:10:00.000Z') };
    // Opening day (7), middle day (24), closing day (17)
    expect(fundingMatchesTrade({ periodAtMs: day1, side: 'long', samples: 7 }, trade, [])).toBe(true);
    expect(fundingMatchesTrade({ periodAtMs: day2, side: 'long', samples: 24 }, trade, [])).toBe(true);
    expect(fundingMatchesTrade({ periodAtMs: day5, side: 'long', samples: 17 }, trade, [])).toBe(true);
    // Mismatched sample count (e.g. mixed closing day with second trade)
    expect(fundingMatchesTrade({ periodAtMs: day5, side: 'long', samples: 23 }, trade, [])).toBe(false);
    // Competing same-side trade crossing an hourly mark on Day 5 blocks attribution even if samples matched
    const laterSameDay = { openedAt: utc('2026-11-14T17:30:00.000Z'), closedAt: Number.POSITIVE_INFINITY };
    expect(fundingMatchesTrade({ periodAtMs: day5, side: 'long', samples: 17 }, trade, [laterSameDay])).toBe(false);
    // Same-day trade crossing 0 hourly marks does NOT block attribution
    const noMarks = { openedAt: utc('2026-11-14T23:15:00.000Z'), closedAt: utc('2026-11-14T23:45:00.000Z') };
    expect(fundingMatchesTrade({ periodAtMs: day5, side: 'long', samples: 17 }, trade, [noMarks])).toBe(true);
    // Wrong side or non-midnight daily row rejected
    expect(fundingMatchesTrade({ periodAtMs: day1, side: 'short', samples: 7 }, trade, [])).toBe(false);
    expect(fundingMatchesTrade({ periodAtMs: day1 + HOUR, side: 'long', samples: 7 }, trade, [])).toBe(false);
    // Hourly rows (no samples) keep exact periodAt > openedAt && periodAt <= closedAt
    expect(fundingMatchesTrade({ periodAtMs: day1, side: 'long' }, trade, [])).toBe(false);
    expect(fundingMatchesTrade({ periodAtMs: day1 + 17 * HOUR, side: 'long' }, trade, [])).toBe(true);
    // A day's sum of one hour stands at 00:00 as well, whichever hour it was
    const late = { ...trade, openedAt: utc('2026-11-10T22:44:00.000Z') };
    expect(fundingMatchesTrade({ periodAtMs: day1, side: 'long', samples: 1 }, late, [])).toBe(true);
    expect(fundingMatchesTrade({ periodAtMs: day1, side: 'long', samples: 1 }, trade, [])).toBe(false);
    expect(fundingUnclear({ periodAtMs: day1, side: 'long', samples: 1 }, trade, [])).toBe(true);
  });

  // Catches: a trade's total that lacks a part of a day's sum and says nothing about it.
  it('says that a trade’s funding isn’t known where a day’s sum touches it and isn’t its own', () => {
    const trade = { side: 'long' as const, openedAt: utc('2026-11-10T16:29:00.000Z'), closedAt: utc('2026-11-14T16:10:00.000Z') };
    const other = { openedAt: utc('2026-11-14T17:30:00.000Z'), closedAt: Number.POSITIVE_INFINITY };
    const day = (periodAtMs: number, samples: number, side: 'long' | 'short' = 'long') => ({ periodAtMs, side, samples });
    expect(fundingUnclear(day(day5, 23), trade, [other])).toBe(true);
    expect(fundingUnclear(day(day5, 17), trade, [other])).toBe(true);
    expect(fundingUnclear(day(day1, 6), trade, [])).toBe(true);
    // A larger short the same day turns the one row of that day around, and this trade's hours are still in it
    expect(fundingUnclear(day(day1, 9, 'short'), trade, [])).toBe(true);
    // Its own whole row, a day it never crossed, and an hourly payment leave nothing open.
    expect(fundingUnclear(day(day5, 17), trade, [])).toBe(false);
    expect(fundingUnclear(day(day1 - DAY, 24, 'short'), trade, [])).toBe(false);
    expect(fundingUnclear(day(day1 - DAY, 24), trade, [])).toBe(false);
    expect(fundingUnclear({ periodAtMs: day1, side: 'long' }, trade, [])).toBe(false);
  });
});
