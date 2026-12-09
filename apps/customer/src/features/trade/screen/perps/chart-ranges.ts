import type { ChartInterval } from '../chart/candles';
import { CANDLE_LIMIT } from '../desk/VenueMarketData';

/** The chart's ranges at its foot (the redesign's bottom bar), each read at the interval that draws it in full. */
export const CHART_RANGES = ['1D', '1W', '1M', '3M', 'YTD', '1Y', '5Y', 'All'] as const;
export type ChartRange = (typeof CHART_RANGES)[number];

/**
 * Each range as the venue is asked for it: the interval and how many candles cover exactly that span, so the chart,
 * fitted to what it holds, shows the range and nothing else. A year is 52 weeks, so five are 260. `All` is the most the
 * venue door serves a chart in one read (`UserVenueDoor.CHART_CANDLE_DEPTH`), a week a candle: deeper than five years.
 */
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

/**
 * What the venue is asked for, for `range` at `now`. This year counts from 1 January (UTC): a candle a day while the desk
 * asks for that many, then a week a candle, from the week 1 January falls in.
 */
export function rangeRead(range: ChartRange, now: number): { interval: ChartInterval; limit: number } {
  if (range !== 'YTD') return RANGE_READ[range];
  const days = Math.floor((now - Date.UTC(new Date(now).getUTCFullYear(), 0, 1)) / DAY_MS) + 1;
  return days <= CANDLE_LIMIT ? { interval: '1d', limit: days } : { interval: '1w', limit: Math.ceil(days / 7) };
}

/** The book's zoom: how many levels each side shows, from the closest in to the most the desk reads. */
export const BOOK_ZOOM = [3, 5, 10] as const;

/**
 * The step the futures book opens at: one in from the deepest, five levels a side, so Zoom out is live at open as in the owner's
 * redesign; the desk still reads ten, and Zoom out shows them.
 */
export const BOOK_ZOOM_OPEN = BOOK_ZOOM.length - 2;
