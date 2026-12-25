import { formatAmount, parseAmount } from '@intafaced/money-math';
import { fillResultOf } from '@intafaced/venue-contracts';
import type { VenueFill } from '../venue-api';
import { moneyUnit } from './own-step';

export { moneyUnit };

/** External: The venue answers with at most this many fills, so a list this long may start in the middle of its oldest day. */
export const VENUE_FILLS_KEPT = 10_000;

/** External: What one fill added to the day or took from it in `asset`, fees included, by the rule the daily loss limit counts with. Null when its fee has no price in that asset. */
export function venueFillResult(fill: VenueFill, asset: string): string | null {
  const result = fillResultOf(
    {
      symbol: fill.symbol,
      price: parseAmount(fill.price),
      venueFee: parseAmount(fill.venueFee),
      builderFee: parseAmount(fill.builderFee),
      feeAsset: moneyUnit(fill.feeAsset),
      realisedPnl: fill.realisedPnl === null ? null : parseAmount(fill.realisedPnl),
    },
    asset,
  );
  return result === null ? null : formatAmount(result);
}
