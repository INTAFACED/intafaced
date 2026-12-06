import { add, compare, sub as minus, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { fillResultOf, type UserVenueFill } from '@intafaced/venue-contracts';

/**
 * The loss in `asset` the venue's fills come to: their realised results less every fee, as a positive amount; zero when
 * they come to a gain. Each fill is counted by `fillResultOf` (venue-contracts), the one count the desk's daily results
 * calendar uses too: a fee in the fill's own base asset (a spot buy's) is valued at the fill's price; a fee in any other
 * asset has no price here, so the day's loss can't be counted and this is `null`, never a guess. Unrealised results on open
 * positions are not counted. Shared by an agent account's daily-loss cap (agent-orders.ts #18) and the person's own daily
 * loss limit (daily-loss-limit.ts), which treat `null` as a loss they can't check.
 */
export function dailyLossOf(
  fills: readonly Pick<UserVenueFill, 'symbol' | 'price' | 'venueFee' | 'builderFee' | 'feeAsset' | 'realisedPnl'>[],
  asset: string,
): Amount | null {
  let result = ZERO;
  for (const f of fills) {
    const one = fillResultOf(f, asset);
    if (one === null) return null;
    result = add(result, one);
  }
  return compare(result, ZERO) < 0 ? minus(ZERO, result) : ZERO;
}

/** 00:00 UTC of `now`'s day: where "today's" loss starts. */
export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** 00:00 UTC of the day after `startOfDay`: when today's loss starts again from zero. */
export function nextUtcDay(startOfDay: Date): Date {
  return new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
}
