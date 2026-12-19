import type { ChartInterval } from '../chart/candles';
import { CANDLE_LIMIT } from '../desk/VenueMarketData';

export const CHART_RANGES = ['1D', '1W', '1M', '3M', 'YTD', '1Y', '5Y', 'All'] as const;
export type ChartRange = (typeof CHART_RANGES)[number];

const ALL_RANGE_DEPTH = 720;

const RANGE_READ: Record<Exclude<ChartRange, 'YTD'>, { interval: ChartInterval; limit: number }> = {
  '1D': { interval: '15m', limit: 96 },
  '1W': { interval: '1h', limit: 168 },
  '1M': { interval: '4h', limit: 180 },
  '3M': { interval: '1d', limit: 90 },
  '1Y': { interval: '1w', limit: 52 },
  '5Y': { interval: '1w', limit: 260 },
  All: { interval: '1w', limit: ALL_RANGE_DEPTH },
};

const DAY_MS = 86_400_000;

export function rangeRead(range: ChartRange, now: number): { interval: ChartInterval; limit: number } {
  if (range !== 'YTD') return RANGE_READ[range];
  const days = Math.floor((now - Date.UTC(new Date(now).getUTCFullYear(), 0, 1)) / DAY_MS) + 1;
  return days <= CANDLE_LIMIT ? { interval: '1d', limit: days } : { interval: '1w', limit: Math.ceil(days / 7) };
}

export const BOOK_ZOOM = [3, 5, 10] as const;

export const DOCKED_BOOK_ZOOM = [5, 10, 20] as const;

export const BOOK_ZOOM_OPEN = BOOK_ZOOM.length - 2;
