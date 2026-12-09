import { describe, expect, it } from 'vitest';
import { CHART_RANGES, rangeRead, type ChartRange } from './chart-ranges';
import { CANDLE_LIMIT } from '../desk/VenueMarketData';

/** The venue door's deepest chart read (UserVenueDoor.CHART_CANDLE_DEPTH), which All asks for. */
const ALL_RANGE_DEPTH = 720;
/** A range read by its word, so this file also loads on a build without 5Y. */
const readOf = (range: string) => rangeRead(range as ChartRange, Date.UTC(2026, 11, 3));

describe('the perp chart ranges', () => {
  // Catches: a chart foot that drops or reorders a range S01 draws, or an All that reads less than 5Y; types
  // accept any list of words and nothing else compares the foot or the reads with the redesign.
  it("are the ranges at the foot of the redesign's workspace chart (S01, #12921), 5Y before All", () => {
    expect(CHART_RANGES).toEqual(['1D', '1W', '1M', '3M', 'YTD', '1Y', '5Y', 'All']);
    expect(readOf('5Y').limit).toBeLessThan(readOf('All').limit);
  });

  it('reads each range at an interval whose candles span exactly that range, within what the desk asks for, All deepest', () => {
    const hours = { '15m': 0.25, '1h': 1, '4h': 4, '1d': 24, '1w': 168 } as Record<string, number>;
    const span = { '1D': 24, '1W': 168, '1M': 720, '3M': 2160, '1Y': 8736, '5Y': 43680 } as Record<string, number>;
    for (const range of CHART_RANGES as readonly string[]) {
      const { interval, limit } = readOf(range);
      if (range === 'All') {
        expect({ interval, limit }).toEqual({ interval: '1w', limit: ALL_RANGE_DEPTH });
        continue;
      }
      expect(limit).toBeLessThanOrEqual(range === '5Y' ? ALL_RANGE_DEPTH : CANDLE_LIMIT);
      if (range === 'YTD') continue;
      expect(limit * hours[interval]!).toBe(span[range]);
    }
  });

  it('reads this year from 1 January: a day a candle, then, past what the desk asks for, a week a candle', () => {
    expect(rangeRead('YTD', Date.UTC(2026, 0, 1, 5))).toEqual({ interval: '1d', limit: 1 });
    expect(rangeRead('YTD', Date.UTC(2026, 2, 1))).toEqual({ interval: '1d', limit: 60 });
    expect(rangeRead('YTD', Date.UTC(2026, 11, 3))).toEqual({ interval: '1w', limit: 49 });
  });
});
