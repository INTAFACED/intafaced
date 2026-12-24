/** What somebody puts at risk in one trade, as a share of the money they trade with: "0.01" is 1 %. */
import type { Account, Dec } from '../plug.ts';
import { cmp, mul, round } from './dec.ts';
import { totalOf } from './total.ts';

/** What the desk's ticket and the phone's form offer. The second is where both begin. */
export const RISKS = ['0.005', '0.01', '0.02', '0.03'] as const;
export const FIRST_RISK = RISKS[1];
/** How many times its own money a new trade is where nobody said it. */
export const FIRST_LEVER = 5;
/** Never more than the share, to the cent. Null: what there is isn't known, or is less than a cent. */
export function riskOf(a: Account | null, share: Dec): Dec | null {
  const own = a && (a.unread?.includes('equity') ? totalOf(a) : a.equity),
    risk = own ? round(mul(own, share, 'floor'), 2, 'floor') : null;
  return risk && cmp(risk, '0') > 0 ? risk : null;
}
