import { formatAmount, parseAmount } from '../../../shared/money';
import type { ChartInterval } from '../chart/candles';
import { CANDLE_LIMIT } from '../desk/VenueMarketData';

/** The chart's ranges at its foot (the redesign's bottom bar), each read at the interval that draws it in full. */
export const CHART_RANGES = ['1D', '1W', '1M', '3M', '1Y', 'All'] as const;
export type ChartRange = (typeof CHART_RANGES)[number];

/**
 * Each range as the venue is asked for it: the interval and how many candles cover exactly that span, so the chart,
 * fitted to what it holds, shows the range and nothing else. `All` is the most the desk asks for, a week a candle.
 */
export const RANGE_READ: Record<ChartRange, { interval: ChartInterval; limit: number }> = {
  '1D': { interval: '15m', limit: 96 },
  '1W': { interval: '1h', limit: 168 },
  '1M': { interval: '4h', limit: 180 },
  '3M': { interval: '1d', limit: 90 },
  '1Y': { interval: '1w', limit: 52 },
  All: { interval: '1w', limit: CANDLE_LIMIT },
};

export interface Change {
  /** The signed difference, a decimal string. */
  diff: string;
  /** The difference over the start, in percent to two places, signed ("-4.07"); null when the start is zero. */
  pct: string | null;
  direction: 'up' | 'down' | 'flat';
}

/** How far the price moved from `from` (the first candle's open in view) to `to` (the last close), exactly. */
export function changeBetween(from: string, to: string): Change {
  const start = parseAmount(from);
  const diff = parseAmount(to) - start;
  const direction = diff > 0n ? 'up' : diff < 0n ? 'down' : 'flat';
  if (start === 0n) return { diff: formatAmount(diff), pct: null, direction };
  // Hundredths of a percent, truncated toward zero: a figure is never rounded up.
  const bp = (diff * 10_000n) / start;
  const abs = bp < 0n ? -bp : bp;
  const pct = `${bp < 0n ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
  return { diff: formatAmount(diff), pct, direction };
}

/**
 * The account's P&L over the day from the venue's own series (oldest first): the last point less the first. Null with
 * fewer than one point: the venue published none, which is never a zero.
 */
export function dayPnl(points: readonly { value: string }[]): string | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;
  return formatAmount(parseAmount(last.value) - parseAmount(first.value));
}

/** The book's zoom: how many levels each side shows, from the closest in to the most the desk reads. */
export const BOOK_ZOOM = [3, 5, 10] as const;
