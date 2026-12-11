import { add, compare, sub as minus, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { fillResultOf, type UserVenueFill } from '@intafaced/venue-contracts';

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

export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function nextUtcDay(startOfDay: Date): Date {
  return new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
}
