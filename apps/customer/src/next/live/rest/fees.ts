import { coinName } from '@intafaced/contracts/coin-name';
import { add, dec, str, times, ZERO } from '../../../data/decimal';
import type { VenueFill } from '../../../features/trade/venue-api';
import type { Dec, Time } from '../../plug';
import { isDollar } from '../money/past';

export interface Paid {
  at: Time;
  /** In dollars. Null: what it was paid in has no price here. */
  fee: Dec | null;
}
/** What a fill cost, in dollars. The exchange takes the fee of a coin somebody buys in that coin: it is worth what the coin was bought at. */
export function feeOfFill(one: VenueFill): Dec | null {
  const [venue, ours, price] = [dec(one.venueFee), dec(one.builderFee ?? '0'), dec(one.price)];
  if (venue === null || ours === null) return null;
  const [cost, asset] = [add(venue, ours), coinName(one.feeAsset)];
  if (cost === ZERO || isDollar(asset)) return str(cost);
  const [base = '', quote = ''] = one.symbol.split('-');
  const priced = price !== null && asset === coinName(base) && isDollar(coinName(quote));
  return priced ? str(times(cost, price)) : null;
}
export const feesOf = (fills: readonly VenueFill[]): Paid[] => fills.map((one) => ({ at: Date.parse(one.filledAt), fee: feeOfFill(one) }));
