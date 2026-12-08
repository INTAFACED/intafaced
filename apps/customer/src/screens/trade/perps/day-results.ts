import { add, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/money-math';
import { fillResultOf } from '@intafaced/venue-contracts';
import type { VenueFill, VenueMarket } from '../../../features/trade/venue-api';

/** The venue keeps only an account's 10,000 most recent fills: a read that returns that many may have lost older ones. */
export const VENUE_FILLS_KEPT = 10_000;
const DAY_MS = 86_400_000;

/** The UTC day a moment falls on, `2026-12-04`: a day ends at 00:00 UTC, as the daily loss limit's does. */
const utcDay = (ms: number): string => new Date(Math.floor(ms / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
/** The UTC month a moment falls in, `2026-12`. */
export const utcMonth = (ms: number): string => utcDay(ms).slice(0, 7);
/** 00:00 UTC on the first of `month`. */
export const monthStart = (month: string): string => `${month}-01T00:00:00.000Z`;
export function monthBy(month: string, step: number): string {
  const first = new Date(monthStart(month));
  return utcMonth(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + step, 1));
}

/** What one day comes to: a result, no trades, or not known (the venue's history can't cover it, or it hasn't come). */
export type DayResult = { day: string; state: 'result'; result: string } | { day: string; state: 'none' | 'unknown' | 'ahead' };

/** The month's days in weeks of seven from Monday; null outside the month. */
export function weeksOf(month: string): (string | null)[][] {
  const first = Date.parse(monthStart(month));
  const days = (Date.parse(monthStart(monthBy(month, 1))) - first) / DAY_MS;
  const before = (new Date(first).getUTCDay() + 6) % 7;
  return Array.from({ length: Math.ceil((before + days) / 7) }, (_, week) =>
    Array.from({ length: 7 }, (_, i) => {
      const n = week * 7 + i - before;
      return n >= 0 && n < days ? utcDay(first + n * DAY_MS) : null;
    }),
  );
}

/** The one asset the venue's perpetuals settle in, as the daily loss limit counts it; null when there isn't exactly one. */
export function collateralOf(markets: readonly Pick<VenueMarket, 'kind' | 'marginAccount' | 'quoteAsset'>[]): string | null {
  const perps = markets.filter((m) => m.kind === 'perpetual');
  const assets = new Set(perps.map((m) => (m.marginAccount?.known ? m.marginAccount.value.collateralAsset : m.quoteAsset)));
  return assets.size === 1 ? ([...assets][0] ?? null) : null;
}

/**
 * A fill's realised result less its fees in `asset`, by the one count the daily loss limit uses too (venue-contracts'
 * `fillResultOf`, under svc-trade's `dailyLossOf`): a fee in the fill's base asset is valued at its price; a fee in any
 * other asset has no price here, so the fill can't be counted (null).
 */
function resultOf(f: VenueFill, asset: string): Amount | null {
  return fillResultOf(
    {
      symbol: f.symbol,
      price: parseAmount(f.price),
      venueFee: parseAmount(f.venueFee),
      builderFee: parseAmount(f.builderFee),
      feeAsset: f.feeAsset,
      realisedPnl: f.realisedPnl === null ? null : parseAmount(f.realisedPnl),
    },
    asset,
  );
}

/** Each day of `month` from `fills`, every fill the venue returned since the month began, as they stood at `now`. */
export function dayResults(fills: readonly VenueFill[], month: string, asset: string, now: number): DayResult[] {
  const times = fills.map((f) => Date.parse(f.filledAt));
  const lastPartDay = fills.length >= VENUE_FILLS_KEPT ? utcDay(times.reduce((a, b) => Math.min(a, b))) : null;
  const sums = new Map<string, Amount | null>();
  fills.forEach((f, i) => {
    const day = utcDay(times[i]!);
    const sum = sums.get(day);
    const result = resultOf(f, asset);
    sums.set(day, sum === null || result === null ? null : add(sum ?? ZERO, result));
  });
  const today = utcDay(now);
  return weeksOf(month)
    .flat()
    .filter((day) => day !== null)
    .map((day) => {
      if (day > today) return { day, state: 'ahead' };
      const sum = sums.get(day);
      if (sum === null || (lastPartDay !== null && day <= lastPartDay)) return { day, state: 'unknown' };
      return sum === undefined ? { day, state: 'none' } : { day, state: 'result', result: formatAmount(sum) };
    });
}
