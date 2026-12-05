import { add, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueFill } from './user-venue.js';

/**
 * WHAT ONE FILL COMES TO IN `asset`: the realised result the venue reports on it, less its fees, the venue's and our
 * builder fee. The one count of a fill, shared by svc-trade's daily loss limit and agent daily-loss cap (`dailyLossOf`)
 * and the desk's daily results calendar, so the two never disagree about the same day.
 *
 * A fee in `asset` is taken as it is. A fee in the fill's own base asset (a spot buy's fee in what it bought) is valued at
 * that fill's price, rounded up. A fee in any other asset has no price here, so the fill can't be counted: `null`, never a
 * guess. Pure: scaled bigints, never a number.
 */
export function fillResultOf(
  fill: Pick<UserVenueFill, 'symbol' | 'price' | 'venueFee' | 'builderFee' | 'feeAsset' | 'realisedPnl'>,
  asset: string,
): Amount | null {
  const fees = add(fill.venueFee, fill.builderFee);
  const realised = fill.realisedPnl ?? ZERO;
  if (fill.feeAsset === asset) return sub(realised, fees);
  if (fill.symbol.startsWith(`${fill.feeAsset}-`)) return sub(realised, mul(fees, fill.price, 'ceil'));
  return null;
}
