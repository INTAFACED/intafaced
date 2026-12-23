import { describe, expect, it } from 'vitest';
import { homeTermsAt } from './home-hours.js';

const closeOf = (coin: string, now: string) => {
  const { session } = homeTermsAt(new Date(now))(coin);
  const close = session.known ? session.value.longClose : null;
  return close ? [close.closesAt.toISOString(), close.reopensAt?.toISOString(), close.bandBps, close.bandMoves] : null;
};

describe('the next stretch of a day or longer without an outside price', () => {
  it.each([
    [
      'a weekend, asked on the Wednesday before it',
      'xyz:AAPL',
      '2026-12-16T15:00:00Z',
      '2026-12-19T01:00:00.000Z',
      '2026-12-21T01:05:00.000Z',
    ],
    [
      'the same weekend, asked in the middle of it',
      'xyz:AAPL',
      '2026-12-20T12:00:00Z',
      '2026-12-19T01:00:00.000Z',
      '2026-12-21T01:05:00.000Z',
    ],
    [
      'Christmas: from the early close on Thursday to Sunday night',
      'xyz:AAPL',
      '2026-12-23T04:00:00Z',
      '2026-12-24T18:00:00.000Z',
      '2026-12-28T01:05:00.000Z',
    ],
    ['a stock with no night session', 'xyz:DKNG', '2026-12-16T15:00:00Z', '2026-12-19T01:00:00.000Z', '2026-12-21T09:00:00.000Z'],
    ['an index', 'xyz:SP500', '2026-12-16T15:00:00Z', '2026-12-18T22:00:00.000Z', '2026-12-20T23:00:00.000Z'],
    [
      'the weekend the US clock changes: it reopens an hour earlier in UTC',
      'xyz:AAPL',
      '2027-03-10T15:00:00Z',
      '2027-03-13T01:00:00.000Z',
      '2027-03-15T00:05:00.000Z',
    ],
  ])('%s', (_name, coin, now, from, until) => {
    expect(closeOf(coin, now)?.slice(0, 2)).toEqual([from, until]);
  });

  it('carries how far the price may move in it, and stays unknown where the hours are not published', () => {
    expect(closeOf('xyz:TSLA', '2026-12-16T15:00:00Z')?.slice(2)).toEqual([500, 2]);
    expect(closeOf('xyz:JPY', '2026-12-23T04:00:00Z')).toBeNull();
    expect(closeOf('xyz:NOTLISTED', '2026-12-16T15:00:00Z')).toBeNull();
  });
});
