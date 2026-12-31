import { add, dec, type Scaled } from '../../data/decimal';
import type { VenueFill } from '../../features/trade/venue-api';

/** What the account received before fees. An entry has no closing result. */
export function settledOf(fill: VenueFill): Scaled | null {
  const gross = dec(fill.realisedPnl);
  const adjustment = fill.settlementAdjustment;
  if (gross === null || adjustment === undefined) return gross;
  const amount = dec(adjustment);
  return amount === null ? null : add(gross, amount);
}
