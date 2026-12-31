import { add, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueFill } from './user-venue.js';

export type FillResultInput = Pick<
  UserVenueFill,
  'symbol' | 'price' | 'venueFee' | 'builderFee' | 'feeAsset' | 'realisedPnl' | 'settledPnl' | 'settlementAdjustment'
>;

export function fillResultOf(fill: FillResultInput, asset: string): Amount | null {
  const fees = add(fill.venueFee, fill.builderFee);
  // A raw practice fill still has the displayed result. Paged fills already put the exact amount in realisedPnl.
  const gross = fill.realisedPnl === null ? ZERO : (fill.settledPnl ?? fill.realisedPnl);
  const realised = add(gross, fill.settlementAdjustment ?? ZERO);
  if (fill.feeAsset === asset) return sub(realised, fees);
  if (fill.symbol.startsWith(`${fill.feeAsset}-`)) return sub(realised, mul(fees, fill.price, 'ceil'));
  return null;
}
