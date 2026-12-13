import { describe, expect, it } from 'vitest';
import { DAY, MINUTE, cycleGap, dayStart, dayTurnWait, weekStart, weekTurnWait } from './clock.mjs';

describe('dayTurnWait', () => {
  const need = 15 * MINUTE;

  it('waits nothing when the UTC day has the whole window left', () => {
    expect(dayTurnWait(Date.parse('2026-11-27T12:00:00Z'), need)).toBe(0);
    expect(dayTurnWait(Date.parse('2026-11-27T23:45:00Z'), need)).toBe(0);
  });

  it('waits into the next UTC day when the window would cross midnight (J-ops-console-07 #9 at 23:58:37Z, run 46083906028)', () => {
    const at = Date.parse('2026-11-27T23:58:37.364Z');
    const wait = dayTurnWait(at, need);
    expect(wait).toBeGreaterThan(0);
    const resumed = at + wait;
    expect(dayStart(resumed)).toBe(Date.parse('2026-11-28T00:00:00Z'));
    // Once resumed, the whole window falls in the new day, so no second wait.
    expect(dayTurnWait(resumed, need)).toBe(0);
    expect(dayStart(resumed + need)).toBe(dayStart(resumed));
  });

  it('waits a file whose losses must stay in one day past midnight (J-derivatives-35 #2 at 23:59:44Z, run 47449594813, #13625)', () => {
    const at = Date.parse('2026-12-04T23:59:44.499Z');
    const resumed = at + dayTurnWait(at, need);
    expect(dayStart(resumed)).toBe(Date.parse('2026-12-05T00:00:00Z'));
    expect(dayStart(resumed + need)).toBe(dayStart(resumed));
  });

  it("keeps a fill and the next steps' read of its day in one UTC day (J-charts-desk-21 #2 at 23:58:35Z, run 49042240616, #15553)", () => {
    // #2 filled at 23:59:10Z and #4 read today's P&L at 00:00:41Z, a day with no trades; #2 to #4 may take 20 minutes.
    const need = 20 * MINUTE;
    const at = Date.parse('2026-12-12T23:58:34.636Z');
    expect(dayStart(Date.parse('2026-12-13T00:00:41.177Z'))).not.toBe(dayStart(at));
    const resumed = at + dayTurnWait(at, need);
    expect(dayStart(resumed)).toBe(Date.parse('2026-12-13T00:00:00Z'));
    expect(dayStart(resumed + need)).toBe(dayStart(resumed));
  });

  it('never waits longer than the window plus the settle, and accepts a Date', () => {
    const at = new Date(Date.parse('2026-11-28T00:00:00Z') - 1);
    const wait = dayTurnWait(at, need);
    expect(wait).toBe(1 + 5_000);
    expect(wait).toBeLessThan(need + 5_000 + 1);
    expect(dayTurnWait(Date.parse('2026-11-28T00:00:00Z'), DAY)).toBe(0);
  });
});

describe('weekTurnWait', () => {
  const need = 28 * MINUTE;

  it('waits nothing when the UTC week has the whole window left, a midnight inside the week included', () => {
    expect(weekTurnWait(Date.parse('2026-11-25T23:59:00Z'), need)).toBe(0);
    expect(weekTurnWait(Date.parse('2026-11-29T23:32:00Z'), need)).toBe(0);
  });

  it('waits into the next UTC week when the window would cross Monday 00:00 UTC (J-wallet-26 #4, run 46321534426)', () => {
    const at = Date.parse('2026-11-29T23:45:00Z');
    const wait = weekTurnWait(at, need);
    expect(wait).toBe(15 * MINUTE + 5_000);
    const resumed = at + wait;
    expect(weekStart(resumed)).toBe(Date.parse('2026-11-30T00:00:00Z'));
    expect(weekTurnWait(resumed, need)).toBe(0);
    expect(weekStart(resumed + need)).toBe(weekStart(resumed));
  });
});

describe('cycleGap', () => {
  it('reads a countdown just past a candle close as near the clock (J-charts-desk-25 #3 at 18:20:01Z, run 47682413904, #14260)', () => {
    // The label still showed the old candle's last second while the clock counted the new 5-minute candle's 299.5 s left.
    expect(Math.abs(1 - 299.514)).toBeGreaterThan(2);
    expect(cycleGap(1, 299.514, 300)).toBeCloseTo(1.486, 3);
    expect(cycleGap(299.514, 1, 300)).toBeCloseTo(1.486, 3);
  });

  it('is the plain gap inside one cycle, and still refuses a countdown far from the clock', () => {
    expect(cycleGap(120, 121.5, 300)).toBeCloseTo(1.5, 3);
    expect(cycleGap(300, 0.2, 300)).toBeCloseTo(0.2, 3);
    expect(cycleGap(60, 210, 300)).toBe(150);
    expect(cycleGap(10, 20, 300)).toBe(10);
  });
});
