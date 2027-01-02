/**
 * The wallet that is open is one they brought. It pays by itself, or Pay uses the one we made, which can't sign while another one is open. Said here once,
 * for the figure, Search and every payment.
 */
import { cmp } from './dec.ts';
import type { Dec } from '../plug.ts';
import type { SpendNow } from '../plug/spend.ts';

/** Why a payment can't go while that one is open. */
export const otherOpen = (name: string): string => `Pay only uses your INTAFACED wallet, and ${name} is open.`;
/** What earns is the dollars of the wallet we made, and only that one signs for it. */
export const savesFromOurs = (name: string): string => `Savings only use your INTAFACED wallet, and ${name} is open.`;
/** Why the wallet they brought pays nobody. `other`: our service didn't say that it knows of it, so it pays as before: not at all. */
export const cantOf = (name: string, why: 'contract' | 'not_connected' | 'other_account' | 'unknown' | 'other'): string =>
  why === 'contract'
    ? `${name} is a smart account, and Pay can’t take its signature. Open your INTAFACED wallet to pay.`
    : why === 'not_connected'
      ? `${name} isn’t connected to your account.`
      : why === 'other_account'
        ? `Another account here pays from ${name}. Open your INTAFACED wallet to pay.`
        : why === 'unknown'
          ? `${name} can’t be checked right now, so nothing goes from it. Try again in a moment.`
          : otherOpen(name);
/** The wallet they chose to pay with lets nobody in: it was disconnected, or it is locked. `asks`: it was just asked again. */
export const cutWords = (name: string, asks = false): string =>
  asks ? `Waiting for ${name}. Confirm there.` : `${name} isn’t connected any more.`;
/** What is signed for later days, or lies in our contract until somebody takes it, leaves only from the wallet we made. */
export const onlyOurs = (what: 'repeat' | 'link'): string =>
  what === 'repeat'
    ? 'Repeating payments go from your INTAFACED wallet. Open it, or pay once.'
    : 'Payment links go from your INTAFACED wallet. Open it, or pay by name.';
export const onceFrom = 'You confirmed this payment before. Look at it in your list. Nothing more was sent.';
/** What "your wallet" is called where the open one is theirs and pays. */
export const walletOr = <T extends string>(brought: SpendNow['brought'], ours: T): string => (brought?.pays ? brought.name : ours);
const some = (one: Dec | null | undefined): one is Dec => !!one && cmp(one, '0') > 0;
/** What lies in both, in none of the figures above, and the next step. Without a full stop: the last one is the screen's. `shown`: an amount as the screen writes it. */
export function broughtSays(brought: SpendNow['brought'], shown: (amount: Dec) => string): readonly string[] {
  if (!brought) return [];
  const { name, amount, ours, move, home, pays } = brought;
  // Its own dollars are in the figure already.
  if (pays) return some(ours) ? [`${shown(ours)} in your INTAFACED wallet. Open it to pay with that`] : [];
  if (some(ours))
    return [...(some(amount) ? [`${shown(amount)} in ${name}`] : []), `${shown(ours)} in your INTAFACED wallet. Open it to pay`];
  if (!some(amount)) return [];
  return [
    `${shown(amount)} in ${name}. ${some(move) ? 'Move it to Spending to pay' : home ? 'Move it to your INTAFACED wallet to pay' : 'Pay only uses your INTAFACED wallet'}`,
  ];
}
