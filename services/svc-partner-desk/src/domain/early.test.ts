import { expect, it } from 'vitest';
import { begunPart, mostNow, type EarlyRow } from './early.js';

const END = Date.parse('2027-12-25T00:00:00Z');
const DAY = 86_400_000;
/** Promised 70% for the time, and told that it is 60% after it. */
const row: EarlyRow = { leader: '0x1', since_ms: '0', until_ms: String(END), share: 70_000, later_share: 60_000, ended_ms: null };

it('an early leader gets the larger one of what was promised and what everybody gets now', () => {
  for (const [ordinary, most] of [
    [50_000, 70_000],
    [60_000, 70_000],
    [75_000, 75_000],
  ] as const) {
    expect(mostNow(row, ordinary, END - 1)).toBe(most);
    expect(begunPart(row, ordinary, END - 100 * DAY)).toMatchObject({ share: most, sharePercent: `${most / 1_000}%`, notice: null });
    // After the time, and for everybody else, it is what the settings say.
    expect(mostNow(row, ordinary, END)).toBe(ordinary);
    expect(mostNow(undefined, ordinary, END - 1)).toBe(ordinary);
  }
  expect(begunPart(row, 75_000, END - DAY).notice).toContain('On 2027-12-25 your part of the app fee goes from 75% to 60%.');
});

it('after the time the notice names the part that a new split can really give out', () => {
  expect(begunPart(row, 60_000, END + DAY).notice).toContain('is 60%, no longer 70%. It happens by itself');
  for (const [ordinary, percent] of [
    [50_000, '50%'],
    [65_000, '65%'],
    [75_000, '75%'],
  ] as const) {
    const part = begunPart(row, ordinary, END + DAY);
    expect(part).toMatchObject({ share: mostNow(row, ordinary, END + DAY), sharePercent: percent, until: null });
    expect(part.notice).toContain(`With a new split you may give out up to ${percent}, and your members then have to accept it`);
    expect(part.notice).toContain('Since 2027-12-25 your desks give out at most 60%');
    expect(part.notice).not.toContain('70%');
  }
  expect(begunPart(row, 65_000, END + 31 * DAY).notice).toBeNull();
});
