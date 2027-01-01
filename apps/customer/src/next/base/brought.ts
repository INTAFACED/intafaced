/**
 * The wallet that is open is one they brought, and Pay uses the one we made: it takes nothing from the open one, and can't sign for the other. Said here
 * once, for the figure, Search and every payment.
 */
import { cmp } from './dec.ts';
import type { Dec } from '../plug.ts';
import type { SpendNow } from '../plug/spend.ts';

/** Why a payment can't go while that one is open. */
export const otherOpen = (name: string): string => `Pay only uses your INTAFACED wallet, and ${name} is open.`;
const some = (one: Dec | null | undefined): one is Dec => !!one && cmp(one, '0') > 0;
/** What lies in both, in none of the figures above, and the next step. Without a full stop: the last one is the screen's. `shown`: an amount as the screen writes it. */
export function broughtSays(brought: SpendNow['brought'], shown: (amount: Dec) => string): readonly string[] {
  if (!brought) return [];
  const { name, amount, ours, move, home } = brought;
  if (some(ours))
    return [...(some(amount) ? [`${shown(amount)} in ${name}`] : []), `${shown(ours)} in your INTAFACED wallet. Open it to pay`];
  if (!some(amount)) return [];
  return [
    `${shown(amount)} in ${name}. ${some(move) ? 'Move it to Spending to pay' : home ? 'Move it to your INTAFACED wallet to pay' : 'Pay only uses your INTAFACED wallet'}`,
  ];
}
