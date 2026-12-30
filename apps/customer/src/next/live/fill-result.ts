import { add, dec, type Scaled } from '../../data/decimal';
import type { VenueFill } from '../../features/trade/venue-api';

/** The venue can settle a close for more or less than the price move. Neither is a fee. */
export const adjustmentOf = (fill: VenueFill & { settlementAdjustment?: string | undefined }): string | undefined =>
  fill.settlementAdjustment;

/** What the account received before fees. An entry has no closing result. */
export function settledOf(fill: VenueFill): Scaled | null {
  const gross = dec(fill.realisedPnl);
  const adjustment = adjustmentOf(fill);
  if (gross === null || adjustment === undefined) return gross;
  const amount = dec(adjustment);
  return amount === null ? null : add(gross, amount);
}
