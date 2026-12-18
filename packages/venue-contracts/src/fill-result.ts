import { add, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueFill } from './user-venue.js';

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
