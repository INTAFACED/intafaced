import { describe, expect, it } from 'vitest';
import { VenueClock } from './clock.js';

const LAG = 300_000;
const MINUTE = 60_000;
/** Our clock and the venue's both count from the same moment here, so the truth is always the time itself. */
const after = (behind: (n: number) => number, answers: number, floor?: number): VenueClock => {
  const clock = new VenueClock(LAG, floor);
  for (let n = 0; n < answers; n += 1) clock.note(n * 5_000 - behind(n), n * 5_000);
  return clock;
};

describe("the venue's clock", () => {
  it('counts from the arrival of an answer, and one slow answer does not put it ahead for good', () => {
    const clock = new VenueClock(LAG);
    clock.note(1_000_000, 500);
    expect(clock.least(1_500)).toBe(1_001_000);
    // Asked long ago, arrived late: it is an older time by then.
    clock.note(1_001_200, 4_000);
    expect(clock.least(4_000)).toBe(1_003_500);
  });

  it('forgets old answers after a few minutes', () => {
    const clock = new VenueClock(LAG);
    clock.note(5_000, 0);
    for (let minute = 1; minute <= 7; minute += 1) clock.note(minute * MINUTE, minute * MINUTE);
    expect(clock.least(8 * MINUTE)).toBe(8 * MINUTE);
  });

  it('starts no earlier than the latest time that is known, and then only goes on', () => {
    const clock = new VenueClock(LAG, 90_000);
    expect(clock.least(0)).toBe(90_000);
    clock.note(20_000, 100);
    expect(clock.least(1_000)).toBe(90_000);
    clock.note(150_000, 2_000);
    expect(clock.least(3_000)).toBe(151_000);
  });

  it('right after a start the latest it can be is five minutes more, until twelve answers over a minute are there', () => {
    expect(after(() => 0, 11).most(50_000, 50_000)).toBe(50_000 + LAG);
    expect(after(() => 0, 13).most(60_000, 60_000)).toBe(60_000);
  });

  it('their servers behind, all twelve of them: our own clock tells', () => {
    const now = 60_000;
    const clock = after(() => MINUTE, 13);
    const reckoned = clock.least(now)!;
    expect(reckoned).toBe(0);
    expect(clock.most(reckoned, now)).toBe(now);
  });

  it('our clock behind: nothing changes', () => {
    expect(after(() => 0, 13).most(60_000, 60_000 - 10 * MINUTE)).toBe(60_000);
  });

  it('our clock ahead: later, but never by more than an answer can be old', () => {
    expect(after(() => 0, 13).most(60_000, 90_000)).toBe(90_000);
    expect(after(() => 0, 13).most(60_000, 60 * MINUTE)).toBe(60_000 + LAG);
  });
});
