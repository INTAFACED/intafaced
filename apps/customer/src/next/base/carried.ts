/** The one amount that a move of money is called by, on every screen. */
import type { Dec } from '../plug.ts';
import type { Move } from '../plug/money.ts';

/**
 * What the other side gets, from the press to the receipt: a fee never changes the amount on the way. What leaves is it only where nobody knows how much
 * arrives, or where it left and wasn't credited.
 */
export const carried = (m: Pick<Move, 'amount' | 'arrives' | 'state'>): Dec =>
  m.state === 'not credited' ? m.amount : (m.arrives ?? m.amount);
