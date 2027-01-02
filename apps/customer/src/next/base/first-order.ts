/**
 * Somebody's very first order, the same on the phone, on the laptop and on the desk: it asks how much to buy, its stop loss stands from the start, and one
 * sentence says what that stop loses. Everything else waits under Details. Only the form changes: size, stop and sending go the way of every order.
 */
import { useState } from 'react';
import type { Dec, Side } from '../plug.ts';
import { cmp } from './dec.ts';

/** A first order is a purchase to them, so these are what they buy and never what it may lose. */
const AMOUNTS = [
  ['$100', '100'],
  ['$500', '500'],
  ['$1,000', '1000'],
] as const;
/** The smallest of them, as the door to it says. */
export const LEAST = AMOUNTS[0][0];
/** Only what they can pay. A stranger has no account yet and sees all of them, and so does whoever opened theirs a moment ago, until what it holds is read. */
export const firstAmounts = (free: Dec | null | undefined, stranger = false): readonly (typeof AMOUNTS)[number][] =>
  stranger || !free ? AMOUNTS : AMOUNTS.filter(([, x]) => cmp(x, free) <= 0);

export const firstQuestion = (side: Side): string => (side === 'long' ? 'How much to buy' : 'How much to short');

/**
 * Their history is read again while the form is open. Once it has begun this way a late answer doesn't rebuild it under their hand, and neither does one
 * that comes after they wrote something (`touched`).
 */
export function useBegins(first: boolean, touched: boolean): boolean {
  const [begins, begin] = useState(first);
  if (first && !touched && !begins) begin(true);
  return begins;
}
