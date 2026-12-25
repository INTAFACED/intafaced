/**
 * Cents as the engine's own sentences say them, so that a figure in the list under a sentence is the same one: what a trade makes is never shown
 * better than it is, and what something costs never smaller.
 */
import { abs, add, cmp, isDec, places, round } from '../../base/dec.ts';
import { noBetter, noLess } from '../../base/dollars.ts';
import type { Dec } from '../../plug.ts';
import { cash } from './kit.tsx';

type Of = Dec | null | undefined;
export const makes = (of: Of): string => cash(of && noBetter(of), true);
export const gets = (of: Of): string => cash(of && noBetter(of));
export const costs = (of: Of): string => cash(of && noLess(of));
/** Dollars to the last digit that was typed: "$0.125" never stands there as "$0.13". */
export const exact = (x: Dec, plus = false): string => {
  const n = places(x);
  return cash(x, plus, n > 2 && n <= 6 ? n : 2);
};
/** One line of a list: money that moved stands to its last digit, as on its receipt, and what trading made in cents. */
export const listed = (what: string, x: Dec, plus = false): string =>
  what === 'deposit' || what === 'withdrawal' || what === 'transfer' ? exact(x, plus) : cash(x, plus);

/** Beside what it is now, what it is once this went through. Where only the exchange can say that, such as with orders on the other side, it says so. */
export const afterwards = (now: Of, after: Of): string => (now != null && after == null ? 'known once done' : cash(after));

/** To the nearest cent; under a dime to more digits, so that a small fee is neither doubled by rounding nor shown as none. */
export const cut = (v: Dec, least: number): Dec =>
  round(v, Math.max(least, cmp(abs(v), '0.1') >= 0 ? 2 : cmp(abs(v), '0.001') >= 0 ? 4 : 6), 'half-up');
/** What was booked: a fee that was paid, what a trade made. Rounded the ordinary way: only what something can still cost is rounded up. */
export const booked = (of: Of, plus = false, least = 2): string => {
  if (!of || !isDec(of)) return cash(of, plus);
  const v = cut(of, least);
  return cash(v, plus, Math.max(2, v.split('.')[1]?.length ?? 0));
};
/** The fewest digits in which the parts, as they are written, come to their whole as it is written. Two, where they are no parts of it. */
export const digitsOf = (parts: readonly Dec[], whole: Dec): number =>
  cmp(add('0', ...parts), whole) !== 0
    ? 2
    : ([2, 4, 6].find((n) => cmp(cut(add('0', ...parts.map((x) => cut(x, n))), n), cut(whole, n)) === 0) ?? 6);
/** The same for the sum of many trades, which stays in cents from a thousand dollars on: four more digits there are only in the way. */
export const sumDigits = (parts: readonly Dec[], whole: Dec): number =>
  parts.some((x) => cmp(abs(x), '1000') >= 0) ? 2 : digitsOf(parts, whole);
