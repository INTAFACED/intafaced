import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Quote } from '../plug.ts';
import { dayOf, spanWords } from './day.ts';

/** TEST figures: 1% in 24 hours, 2% since the close at `at`. */
const share = (at: string): Pick<Quote, 'change24h' | 'sinceClose'> => ({
  change24h: '0.01',
  sinceClose: { at: Date.parse(at), move: '0.02' },
});
const says = (at: string, now: string): string => {
  const { move, closed } = dayOf(share(at), Date.parse(now));
  return `${move} ${spanWords(closed)}`;
};
const DAY = '0.01 in 24 hours';

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

// Catches: a close by a rule that forgets weekends, holidays, half days or the other hour of summer time: the figure would stand under the wrong day.
describe('a share counts from the last close of New York', () => {
  it.each([
    ['in the week', '2026-12-16T21:00:00Z', '2026-12-17T10:00:00Z', 'Wed 16:00'],
    ['while New York is open', '2026-12-16T21:00:00Z', '2026-12-17T18:00:00Z', 'Wed 16:00'],
    ['over a weekend', '2026-12-18T21:00:00Z', '2026-12-20T23:00:00Z', 'Fri 16:00'],
    ['on Monday before the close', '2026-12-18T21:00:00Z', '2026-12-21T20:59:00Z', 'Fri 16:00'],
    ['from a half day', '2026-12-24T18:00:00Z', '2026-12-24T18:01:00Z', 'Thu 13:00'],
    ['on a holiday', '2026-12-24T18:00:00Z', '2026-12-25T21:30:00Z', 'Thu 13:00'],
    ['over the holiday and its weekend', '2026-12-24T18:00:00Z', '2026-12-28T20:59:00Z', 'Thu 13:00'],
    ['before summer time begins', '2027-03-12T21:00:00Z', '2027-03-14T06:30:00Z', 'Fri 16:00'],
    ['in the hour after it began', '2027-03-12T21:00:00Z', '2027-03-14T07:30:00Z', 'Fri 16:00'],
    ['on the first day in summer time', '2027-03-15T20:00:00Z', '2027-03-15T20:01:00Z', 'Mon 16:00'],
    ['in the hour that comes twice in autumn', '2027-11-05T20:00:00Z', '2027-11-07T06:30:00Z', 'Fri 16:00'],
    ['on the first day in winter time', '2027-11-08T21:00:00Z', '2027-11-08T21:01:00Z', 'Mon 16:00'],
  ])('%s', (_, close, now, words) => {
    expect(says(close, now)).toBe(`0.02 since New York closed, ${words}`);
  });

  it.each([
    ['the half day taken for a whole one', '2026-12-24T21:00:00Z', '2026-12-25T12:00:00Z'],
    ['the holiday itself', '2026-12-25T21:00:00Z', '2026-12-26T12:00:00Z'],
    ['winter time in summer', '2027-03-15T21:00:00Z', '2027-03-16T12:00:00Z'],
    ['a close of another day, read long ago', '2026-12-15T21:00:00Z', '2026-12-17T12:00:00Z'],
    ['a close after this calendar', '2029-01-05T21:00:00Z', '2029-01-06T12:00:00Z'],
  ])('never from %s: then it is the 24 hours, and says so', (_, close, now) => {
    expect(says(close, now)).toBe(DAY);
  });

  // Catches: every share jumping to 24 hours at four, for as long as the new close isn't read; or yesterday's close standing there all evening.
  it('keeps the close before for the hour in which the new one is read, and names it', () => {
    expect(says('2026-12-15T21:00:00Z', '2026-12-16T21:20:00Z')).toBe('0.02 since New York closed, Tue 16:00');
    expect(says('2026-12-15T21:00:00Z', '2026-12-16T22:00:00Z')).toBe(DAY);
  });

  it('never makes a zero of what nobody knows', () => {
    expect(dayOf({ change24h: '0.01' })).toEqual({ move: '0.01', closed: null });
    expect(dayOf({ change24h: null })).toEqual({ move: null, closed: null });
    expect(dayOf(undefined)).toEqual({ move: null, closed: null });
  });
});
