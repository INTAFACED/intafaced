import { add, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/money-math';
import { fillResultOf } from '@intafaced/venue-contracts';
import type { VenueFill, VenueMarket } from '../../venue-api';
import { utcDay, utcMonth } from '../../../../shared/time';

const VENUE_FILLS_KEPT = 10_000;
const DAY_MS = 86_400_000;

export { utcMonth };
export const monthStart = (month: string): string => `${month}-01T00:00:00.000Z`;
export function monthBy(month: string, step: number): string {
  const first = new Date(monthStart(month));
  return utcMonth(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + step, 1));
}

export type DayResult = { day: string; state: 'result'; result: string } | { day: string; state: 'none' | 'unknown' | 'ahead' };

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

export function collateralOf(markets: readonly Pick<VenueMarket, 'kind' | 'marginAccount' | 'quoteAsset'>[]): string | null {
  const perps = markets.filter((m) => m.kind === 'perpetual');
  const assets = new Set(perps.map((m) => (m.marginAccount?.known ? m.marginAccount.value.collateralAsset : m.quoteAsset)));
  return assets.size === 1 ? ([...assets][0] ?? null) : null;
}

export function resultOf(f: VenueFill, asset: string): Amount | null {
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

function sumsByDay(fills: readonly VenueFill[], asset: string): Map<string, Amount | null> {
  const sums = new Map<string, Amount | null>();
  for (const f of fills) {
    const day = utcDay(Date.parse(f.filledAt));
    const sum = sums.get(day);
    const result = resultOf(f, asset);
    sums.set(day, sum === null || result === null ? null : add(sum ?? ZERO, result));
  }
  return sums;
}

export const cutShort = (fills: readonly VenueFill[]): boolean => fills.length >= VENUE_FILLS_KEPT;

const lastPartDayOf = (fills: readonly VenueFill[]): string | null =>
  cutShort(fills) ? utcDay(fills.map((f) => Date.parse(f.filledAt)).reduce((a, b) => Math.min(a, b))) : null;

const stateOf = (day: string, sum: Amount | null | undefined, lastPartDay: string | null): DayResult => {
  if (sum === null || (lastPartDay !== null && day <= lastPartDay)) return { day, state: 'unknown' };
  return sum === undefined ? { day, state: 'none' } : { day, state: 'result', result: formatAmount(sum) };
};

export function dayResults(fills: readonly VenueFill[], month: string, asset: string, now: number): DayResult[] {
  const lastPartDay = lastPartDayOf(fills);
  const sums = sumsByDay(fills, asset);
  const today = utcDay(now);
  return weeksOf(month)
    .flat()
    .filter((day) => day !== null)
    .map((day) => (day > today ? { day, state: 'ahead' } : stateOf(day, sums.get(day), lastPartDay)));
}

export function lastDays(now: number, count: number): string[] {
  return Array.from({ length: count }, (_, i) => utcDay(now - (count - 1 - i) * DAY_MS));
}

export function resultsOver(fills: readonly VenueFill[], days: readonly string[], asset: string): DayResult[] {
  const lastPartDay = lastPartDayOf(fills);
  const sums = sumsByDay(fills, asset);
  return days.map((day) => stateOf(day, sums.get(day), lastPartDay));
}
