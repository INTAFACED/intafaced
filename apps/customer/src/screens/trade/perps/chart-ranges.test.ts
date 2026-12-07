import { describe, expect, it } from 'vitest';
import { BOOK_ZOOM, CHART_RANGES, rangeRead } from './chart-ranges';
import { BOOK_DEPTH, CANDLE_LIMIT } from '../desk/VenueMarketData';

describe('the perp chart ranges', () => {
  it('reads each range at an interval whose candles span exactly that range, within what the desk asks for', () => {
    const hours = { '15m': 0.25, '1h': 1, '4h': 4, '1d': 24, '1w': 168 } as Record<string, number>;
    const span = { '1D': 24, '1W': 168, '1M': 720, '3M': 2160, '1Y': 8736 } as Record<string, number>;
    for (const range of CHART_RANGES) {
      const { interval, limit } = rangeRead(range, Date.UTC(2026, 11, 3));
      expect(limit).toBeLessThanOrEqual(CANDLE_LIMIT);
      if (range === 'All' || range === 'YTD') continue;
      expect(limit * hours[interval]!).toBe(span[range]);
    }
  });

  it('reads this year from 1 January: a day a candle, then, past what the desk asks for, a week a candle', () => {
    expect(rangeRead('YTD', Date.UTC(2026, 0, 1, 5))).toEqual({ interval: '1d', limit: 1 });
    expect(rangeRead('YTD', Date.UTC(2026, 2, 1))).toEqual({ interval: '1d', limit: 60 });
    expect(rangeRead('YTD', Date.UTC(2026, 11, 3))).toEqual({ interval: '1w', limit: 49 });
  });

  it('zooms the book no deeper than the desk reads', () => {
    expect(Math.max(...BOOK_ZOOM)).toBe(BOOK_DEPTH);
  });
});
