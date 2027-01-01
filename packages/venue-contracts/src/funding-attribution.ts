const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface FundingTradeWindow {
  readonly side: 'long' | 'short';
  readonly openedAt: number;
  readonly closedAt: number;
}

export interface FundingPaymentWindow {
  readonly periodAtMs: number;
  readonly side?: 'long' | 'short';
  readonly samples?: number;
}

/**
 * Count how many UTC hourly funding marks `dayStart + h * HOUR_MS` (`h in 0..23`)
 * satisfy `openedAt < mark && mark <= closedAt`.
 */
export function dailyHourlyMarks(dayStart: number, openedAt: number, closedAt: number): number {
  if (closedAt < dayStart || openedAt >= dayStart + 23 * HOUR_MS || closedAt <= openedAt) return 0;
  const first = openedAt < dayStart ? 0 : Math.floor((openedAt - dayStart) / HOUR_MS) + 1;
  const last = closedAt >= dayStart + 23 * HOUR_MS ? 23 : Math.floor((closedAt - dayStart) / HOUR_MS);
  return last >= first ? last - first + 1 : 0;
}

/**
 * External: After ~11-12 days, Hyperliquid aggregates hourly `userFunding` rows into one UTC-day row
 * stamped at `00:00:00 UTC` with `delta.nSamples` (`1..24`) hourly settlements in `[T, T + 23h]` inclusive.
 *
 * Strict unambiguous attribution rule:
 * - Hourly rows (no `samples`): exact existing rule `openedAt < periodAtMs <= closedAt`
 *   (and `side` matches when specified).
 * - Daily-aggregated rows (`samples` at `00:00:00 UTC`, one hour's too): attributed to `trade` ONLY IF:
 *   1. `side` matches (when specified on the payment),
 *   2. `dailyHourlyMarks(T, trade.openedAt, trade.closedAt) === samples` (exact count match), AND
 *   3. No other trade on the same market & side crossed any hourly mark on that UTC day.
 * When ambiguous (multiple same-day trades or sample-count mismatch), returns false without guessing a split: then
 * `fundingUnclear` is true, and what the trade paid isn't known.
 */
export function fundingMatchesTrade(
  payment: FundingPaymentWindow,
  trade: FundingTradeWindow,
  otherSameSideTrades: readonly Pick<FundingTradeWindow, 'openedAt' | 'closedAt'>[],
): boolean {
  if (payment.side !== undefined && payment.side !== trade.side) return false;
  const { periodAtMs, samples } = payment;
  if (samples === undefined) {
    return periodAtMs > trade.openedAt && periodAtMs <= trade.closedAt;
  }
  if (!Number.isInteger(samples) || periodAtMs % DAY_MS !== 0) return false;
  if (dailyHourlyMarks(periodAtMs, trade.openedAt, trade.closedAt) !== samples) return false;
  for (const other of otherSameSideTrades) {
    if (dailyHourlyMarks(periodAtMs, other.openedAt, other.closedAt) > 0) return false;
  }
  return true;
}

/**
 * A day's sum that can hold some of this trade's funding and that `fundingMatchesTrade` can't give it whole. Whoever adds
 * up what the trade paid has to say "not known" then: a total without the row looks right and is wrong.
 *
 * External: a market has one such row a day, whatever was open there. Where a short and a long both were, it holds the funding of both, and its size is
 * their mean: 2 hours of 17,500 short and 5 of 5,000 long read -1,428.57 over 7 (1,473 days of 87 public accounts, none with two rows, 1 January 2027).
 * So the other side on it doesn't make it another trade's.
 */
export function fundingUnclear(
  payment: FundingPaymentWindow,
  trade: FundingTradeWindow,
  otherSameSideTrades: readonly Pick<FundingTradeWindow, 'openedAt' | 'closedAt'>[],
): boolean {
  if (payment.samples === undefined) return false;
  const day = payment.periodAtMs - (payment.periodAtMs % DAY_MS);
  return dailyHourlyMarks(day, trade.openedAt, trade.closedAt) > 0 && !fundingMatchesTrade(payment, trade, otherSameSideTrades);
}
