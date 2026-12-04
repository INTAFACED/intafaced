/**
 * The scanner's asset panel, without React: ranges, averages and moves from the venue's own candles. Every figure is a
 * decimal string in and out, worked as scaled bigints.
 */
import type { VenueCandle } from '../../../features/trade/venue-api';
import { compare, dec, maxOf, minOf, ratio, SCALE, str, sub, sumOf, type Scaled } from '../../../data/decimal';

/** Why a figure is missing: its read is still out, its read failed, or the venue answered and publishes none. */
export type Missing = 'reading' | 'unread' | 'unpublished';
export const missingOf = (status: string): Missing =>
  status === 'loading' ? 'reading' : status === 'error' || status === 'refused' ? 'unread' : 'unpublished';

export interface PriceRange {
  low: string;
  high: string;
  /** Where the price sits from the low (0) to the high (100), in whole tenths of a percent; null with no price. */
  at: string | null;
}

/** The range between two prices, stretched to hold the price now: a candle can be a minute older than the mark. */
export function rangeOf(low: string | null, high: string | null, price: string | null): PriceRange | null {
  const now = dec(price);
  const lows = [dec(low), now].filter((v): v is Scaled => v !== null);
  const highs = [dec(high), now].filter((v): v is Scaled => v !== null);
  if (dec(low) === null || dec(high) === null) return null;
  const least = minOf(lows)!;
  const most = maxOf(highs)!;
  const share = now === null ? null : ratio(sub(now, least), sub(most, least));
  return { low: str(least), high: str(most), at: share === null ? null : percent(share) };
}

/** A share of one as a percent to one place, for a position on a bar ("64.7"). */
const percent = (share: Scaled) => {
  const tenths = (share * 1000n + SCALE / 2n) / SCALE;
  return `${tenths / 10n}.${tenths % 10n}`;
};

/** The lowest and highest price over the candles. */
export function spanOf(candles: readonly VenueCandle[]): { low: string | null; high: string | null } {
  const low = minOf(candles.flatMap((c) => dec(c.lowPrice) ?? []));
  const high = maxOf(candles.flatMap((c) => dec(c.highPrice) ?? []));
  return { low: low === null ? null : str(low), high: high === null ? null : str(high) };
}

/** The last `days` whole days: the newest candle is today's, still open. Null when the venue has fewer. */
const wholeDays = (daily: readonly VenueCandle[], days: number): readonly VenueCandle[] | null =>
  daily.length > days ? daily.slice(-days - 1, -1) : null;

const mean = (values: readonly Scaled[]): string | null => (values.length === 0 ? null : str(sumOf(values) / BigInt(values.length)));

/** The average base volume of the last `days` whole days. */
export function averageVolume(daily: readonly VenueCandle[], days: number): string | null {
  const held = wholeDays(daily, days);
  return held && mean(held.flatMap((c) => dec(c.baseVolume) ?? []));
}

/** How far a day's high stands over its low, as a share of its open, averaged over the last `days` whole days. */
export function averageSwing(daily: readonly VenueCandle[], days: number): string | null {
  const held = wholeDays(daily, days);
  return held && mean(held.flatMap((c) => ratio(sub(dec(c.highPrice) ?? 0n, dec(c.lowPrice) ?? 0n), dec(c.openPrice) ?? 0n) ?? []));
}

/** The largest rise and fall of one whole day, open to close, as a share of its open; null when no day went that way. */
export function largestMoves(daily: readonly VenueCandle[]): { rise: string | null; fall: string | null } {
  const moves = daily
    .slice(0, -1)
    .flatMap((c) => ratio(sub(dec(c.closePrice) ?? 0n, dec(c.openPrice) ?? 0n), dec(c.openPrice) ?? 0n) ?? []);
  const rise = maxOf(moves);
  const fall = minOf(moves);
  return {
    rise: rise !== null && compare(rise, 0n) > 0 ? str(rise) : null,
    fall: fall !== null && compare(fall, 0n) < 0 ? str(fall) : null,
  };
}
