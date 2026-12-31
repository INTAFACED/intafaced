import { signedClose } from '@intafaced/contracts/signed-close';
import type { Act } from './while-paused.js';

/** The exchange gives such an order five minutes. A little more, for clocks that differ. */
const LANDS_WITHIN_MS = 10 * 60_000;

/**
 * One order that only closes a trade, signed by the wallet itself. While an account is paused somebody still has to get out of a trade that loses, and
 * every key that could do it for them has ended. It opens nothing, pays nobody, and what it brings stays in the same trading account.
 */
export function closesATrade(act: Act, now: number): boolean {
  if (act.is !== 'typed') return false;
  const { domain, types, primaryType, message } = act;
  const close = signedClose({ domain, types, primaryType, message }, act.from);
  return close !== null && Number(close.expiresAfter) <= now + LANDS_WITHIN_MS;
}
