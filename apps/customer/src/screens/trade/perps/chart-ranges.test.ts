import { describe, expect, it } from 'vitest';
import { BOOK_ZOOM, CHART_RANGES, RANGE_READ, changeBetween, dayPnl } from './chart-ranges';
import { BOOK_DEPTH, CANDLE_LIMIT } from '../desk/VenueMarketData';

describe('the perp chart ranges', () => {
  it('reads each range at an interval whose candles span exactly that range, within what the desk asks for', () => {
    const hours = { '15m': 0.25, '1h': 1, '4h': 4, '1d': 24, '1w': 168 } as Record<string, number>;
    const span = { '1D': 24, '1W': 168, '1M': 720, '3M': 2160, '1Y': 8736 } as Record<string, number>;
    for (const range of CHART_RANGES) {
      const { interval, limit } = RANGE_READ[range];
      expect(limit).toBeLessThanOrEqual(CANDLE_LIMIT);
      if (range === 'All') continue;
      expect(limit * hours[interval]!).toBe(span[range]);
    }
  });

  it('says the change from the first open to the last close exactly, truncated, never rounded up', () => {
    expect(changeBetween('127.44', '132.63')).toEqual({ diff: '5.19', pct: '4.07', direction: 'up' });
    expect(changeBetween('132.63', '127.44')).toEqual({ diff: '-5.19', pct: '-3.91', direction: 'down' });
    expect(changeBetween('3', '3.0')).toEqual({ diff: '0', pct: '0.00', direction: 'flat' });
    expect(changeBetween('0', '1').pct).toBeNull();
  });

  it("takes the day's P&L from the venue's series, and none when it published none", () => {
    expect(dayPnl([{ value: '0' }, { value: '-3.5' }, { value: '12.25' }])).toBe('12.25');
    expect(dayPnl([{ value: '10' }, { value: '4' }])).toBe('-6');
    expect(dayPnl([])).toBeNull();
  });

  it('zooms the book no deeper than the desk reads', () => {
    expect(Math.max(...BOOK_ZOOM)).toBe(BOOK_DEPTH);
  });
});
