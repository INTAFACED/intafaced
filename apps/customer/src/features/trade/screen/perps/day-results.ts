import { add, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/money-math';
import { fillResultOf } from '@intafaced/venue-contracts';
import type { VenueFill, VenueFundingPayment, VenueMarket } from '../../venue-api';
import { moneyUnit } from '../futures/venue-history-logic';
import { utcDay, utcMonth } from '../../../../shared/time';

export const VENUE_FILLS_KEPT = 10_000;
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
      feeAsset: moneyUnit(f.feeAsset),
      realisedPnl: f.realisedPnl === null ? null : parseAmount(f.realisedPnl),
    },
    asset,
  );
}

export function dayResults(
  fills: readonly VenueFill[],
  month: string,
  asset: string,
  now: number,
  payments: readonly VenueFundingPayment[] = [],
): DayResult[] {
  const times = fills.map((f) => Date.parse(f.filledAt));
  const lastPartDay = fills.length >= VENUE_FILLS_KEPT ? utcDay(times.reduce((a, b) => Math.min(a, b))) : null;
  const sums = new Map<string, Amount | null>();
  fills.forEach((f, i) => {
    const day = utcDay(times[i]!);
    const sum = sums.get(day);
    const result = resultOf(f, asset);
    sums.set(day, sum === null || result === null ? null : add(sum ?? ZERO, result));
  });
  for (const p of payments) {
    const day = utcDay(Date.parse(p.periodAt));
    const sum = sums.get(day);
    sums.set(day, sum === null || moneyUnit(p.asset) !== asset ? null : add(sum ?? ZERO, parseAmount(p.amount)));
  }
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

export interface MonthSum {
  readonly result: string;
  readonly up: number;
  readonly down: number;
  readonly unknown: number;
}

export function monthSum(days: readonly DayResult[]): MonthSum | null {
  const known = days.flatMap((d) => (d.state === 'result' ? [parseAmount(d.result)] : []));
  if (known.length === 0) return null;
  return {
    result: formatAmount(known.reduce((sum, one) => add(sum, one), ZERO)),
    up: known.filter((one) => one > ZERO).length,
    down: known.filter((one) => one < ZERO).length,
    unknown: days.filter((d) => d.state === 'unknown').length,
  };
}
