import { signedClose, signedTakeBack } from '@intafaced/contracts/signed-close';
import type { Act } from './while-paused.js';

/** The exchange gives such an order five minutes. A little more, for clocks that differ. */
const LANDS_WITHIN_MS = 10 * 60_000;

/**
 * One order that only closes a trade, or that waiting orders are taken back, signed by the wallet itself. While an account is paused somebody still has to
 * get out of a trade that loses, and every key that could do it for them has ended. It opens nothing, pays nobody, and what it brings stays in the same
 * trading account.
 */
export function closesOrTakesBack(act: Act, now: number): boolean {
  if (act.is !== 'typed') return false;
  const one = signedClose(act, act.from) ?? signedTakeBack(act, act.from);
  return one !== null && Number(one.expiresAfter) <= now + LANDS_WITHIN_MS;
}
