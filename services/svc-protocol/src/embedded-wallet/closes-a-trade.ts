import { BETA_TESTNET_CHAIN_IDS } from '@intafaced/config';
import { signedClose, signedCloseBeside, signedPayBack, signedTakeBack } from '@intafaced/contracts/signed-close';
import type { Act } from './while-paused.js';

/** The practice exchange, the only one that lends (`PRACTICE_VENUE_ID` in packages/venue-contracts). */
const LENDER = 'intafaced-practice';
/** The exchange gives such an order five minutes. A little more, for clocks that differ. */
const LANDS_WITHIN_MS = 10 * 60_000;

/**
 * One order that only closes a trade, or that waiting orders are taken back, signed by the wallet itself. While an account is paused somebody still has to
 * get out of a trade that loses, and every key that could do it for them has ended. It opens nothing, pays nobody, and what it brings stays in the same
 * trading account. What a copy or an idea of theirs still holds lies in an account of theirs beside the main one: there it is the closing order alone
 * (project-state decision PR #6230).
 */
export function closesOrTakesBack(act: Act, now: number): boolean {
  if (act.is !== 'typed') return false;
  const one = signedClose(act, act.from) ?? signedCloseBeside(act, act.from) ?? signedTakeBack(act, act.from);
  return one !== null && Number(one.expiresAfter) <= now + LANDS_WITHIN_MS;
}

/**
 * A loan on the person's own coins, paid back with their own dollars, both at the practice exchange. Only one made right now, that ends within minutes: signed
 * during a freeze and kept for later, it could pay back a loan that they take long after it.
 */
export function paysLoanBack(act: Act, now: number): boolean {
  const one = act.is === 'typed' ? signedPayBack(act, act.from) : null;
  if (one?.venue !== LENDER || !BETA_TESTNET_CHAIN_IDS.has(one.chainId)) return false;
  return Math.abs(Number(one.nonce) - now) <= LANDS_WITHIN_MS && Number(one.expiresAfter) <= now + LANDS_WITHIN_MS;
}
