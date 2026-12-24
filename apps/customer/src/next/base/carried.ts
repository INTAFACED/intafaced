/** The one amount that a move of money is called by, on every screen. */
import type { Dec } from '../plug.ts';
import type { Move } from '../plug/money.ts';

/**
 * What the other side gets, from the review to the receipt: a fee never changes the amount on the way. What leaves is it only where nobody knows how much
 * arrives, or where it left and wasn't credited.
 */
export const carried = <A extends Dec | null>(m: { amount: A; arrives: Dec | null; state?: Move['state'] }): A | Dec =>
  m.state === 'not credited' ? m.amount : (m.arrives ?? m.amount);
