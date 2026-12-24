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
/** What each fill cost. The exchange takes the fee of a coin somebody buys in that coin: it is worth what the coin was bought at. */
export function feesOf(fills: readonly VenueFill[]): Paid[] {
  return fills.map((one) => {
    const [venue, ours, price] = [dec(one.venueFee), dec(one.builderFee ?? '0'), dec(one.price)];
    const at = Date.parse(one.filledAt);
    if (venue === null || ours === null) return { at, fee: null };
    const [cost, asset] = [add(venue, ours), coinName(one.feeAsset)];
    if (cost === ZERO || isDollar(asset)) return { at, fee: str(cost) };
    const [base = '', quote = ''] = one.symbol.split('-');
    const priced = price !== null && asset === coinName(base) && isDollar(coinName(quote));
    return { at, fee: priced ? str(times(cost, price)) : null };
  });
}
