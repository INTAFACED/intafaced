import type { VenueCandle } from '../../venue-api';
import { compare, dec, maxOf, minOf, ratio, SCALE, str, sub, sumOf, type Scaled } from '../../../../data/decimal';

export type Missing = 'reading' | 'unread' | 'unpublished';
export const missingOf = (status: string): Missing =>
  status === 'loading' ? 'reading' : status === 'error' || status === 'refused' ? 'unread' : 'unpublished';

export interface PriceRange {
  low: string;
  high: string;
  at: string | null;
}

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

const percent = (share: Scaled) => {
  const tenths = (share * 1000n + SCALE / 2n) / SCALE;
  return `${tenths / 10n}.${tenths % 10n}`;
};

export function spanOf(candles: readonly VenueCandle[]): { low: string | null; high: string | null } {
  const low = minOf(candles.flatMap((c) => dec(c.lowPrice) ?? []));
  const high = maxOf(candles.flatMap((c) => dec(c.highPrice) ?? []));
  return { low: low === null ? null : str(low), high: high === null ? null : str(high) };
}

const wholeDays = (daily: readonly VenueCandle[], days: number): readonly VenueCandle[] | null =>
  daily.length > days ? daily.slice(-days - 1, -1) : null;

const mean = (values: readonly Scaled[]): string | null => (values.length === 0 ? null : str(sumOf(values) / BigInt(values.length)));

export function averageVolume(daily: readonly VenueCandle[], days: number): string | null {
  const held = wholeDays(daily, days);
  return held && mean(held.flatMap((c) => dec(c.baseVolume) ?? []));
}

export function averageSwing(daily: readonly VenueCandle[], days: number): string | null {
  const held = wholeDays(daily, days);
  return held && mean(held.flatMap((c) => ratio(sub(dec(c.highPrice) ?? 0n, dec(c.lowPrice) ?? 0n), dec(c.openPrice) ?? 0n) ?? []));
}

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
