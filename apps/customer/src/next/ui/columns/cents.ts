/**
 * Cents as the engine's own sentences say them, so that a figure in the list under a sentence is the same one: what a trade makes is never shown
 * better than it is, and what something costs never smaller.
 */
import { centsTo, noBetter } from '../../base/cents.ts';
import { places } from '../../base/dec.ts';
import { cut } from '../../base/activity-amounts.ts';
import { money } from '../../base/format.ts';
import type { Dec } from '../../plug.ts';
import { cash } from './figure.ts';

export { centsTo, cut };
export type Of = Dec | null | undefined;
export const makes = (of: Of): string => cash(of && noBetter(of), true);
export const gets = (of: Of): string => cash(of && noBetter(of));
/** What arrived for a coin, after the fee: the same figure on its line, on its page and on its receipt. A coin stands to its last digit. */
export const arrived = ({ amount, asset }: { amount: Dec; asset: string }): string =>
  asset === 'USDC' ? gets(amount) : `${money(amount, { places: places(amount) })} ${asset}`;
/** Dollars to the last digit that was typed: "$0.125" never stands there as "$0.13". */
export const exact = (x: Dec, plus = false): string => {
  const n = places(x);
  return cash(x, plus, n > 2 && n <= 6 ? n : 2);
};
