/**
 * How an amount of money becomes cents, and cents become text: here and nowhere else, so that two screens never say two amounts of one thing. The name says
 * the direction. `garden/cents-in-one-place` refuses another rounding to cents in the app.
 *
 * - `noBetter`: what somebody gets, has free or may take. Rounded down, a loss away from nothing: a cent that isn't there is never promised.
 * - `noLess`: what something costs, lacks or can still lose. Rounded up: it is never shown smaller than it is.
 * - `nearest`: what has happened and was booked. Neither side is favoured.
 *
 * None of them takes what isn't known: that is null before it comes here, and is said in words, never as $0.00.
 */
import { CENT, centsDown, centsNear, centsTo as shared, sharedCents, type Part } from '@intafaced/money-math/cents';
import { add, cmp, fromAtoms, mul, round, toAtoms, type Rounding } from './dec.ts';
import { money } from './format.ts';
import type { Dec } from '../plug.ts';

export const noBetter = (a: Dec): Dec => round(a, 2, 'floor');
export const noLess = (a: Dec): Dec => round(a, 2, 'ceil');
export const nearest = (a: Dec): Dec => round(a, 2, 'half-up');

/**
 * One cent in the exact whole numbers that `live/` counts in, 10^-18 of a dollar each, as `toAtoms` gives them, and the same three on those numbers. Our
 * services cut the parts of a sum with the same lines, so that what they write down is what a screen shows.
 */
export { CENT, centsDown, centsNear, sharedCents };
export type { Part };
export const centsUp = (a: bigint): bigint => -centsDown(-a);

/** A share in percent, a rate or a multiple with two decimals: "2.35" of "2.35%" or "2.35×". Never an amount of money. */
export const hundredths = (a: Dec, way: Rounding): Dec => round(a, 2, way);
/** "0.0235" in percent, with two decimals. */
export const percentOf = (share: Dec, way: Rounding): Dec => hundredths(mul(share, '100', way), way);

/** What one coin costs: cents from a dollar on, and below it up to eight digits. Under half a cent it would read as nothing. */
export const eachAt = (a: Dec): Dec => (cmp(a, '1') < 0 ? round(a, 8, 'half-up') : nearest(a));

/** "$1,204.50", "−$0.40". `plus`: a gain says "+". `bare`: no cents where there are none, "$300". The amount is in cents already, or its `places` say how many. */
export function usd(a: Dec, { plus = false, places = 2, bare = false }: { plus?: boolean; places?: number; bare?: boolean } = {}): string {
  const text = money(a, { plus, places }).replace(/^([−+]?)/, '$1$$');
  return bare ? text.replace(/\.0+$/, '') : text;
}

/** What was read off a curve that is only drawn, such as a past day under a finger. Any other amount is text from the start and never a number. */
export const drawn = (v: number): Dec => nearest(v.toFixed(2));

/** The same for amounts as text, where no part comes before another. */
export const centsTo = (parts: readonly Dec[], whole: Dec): Dec[] => shared(parts.map(toAtoms), toAtoms(whole)).map(fromAtoms);
/** The rows of one list in cents that come to its total, as `way` writes that: whoever shows both takes both from here. */
export const centsOf = (rows: readonly Dec[], way: (a: Dec) => Dec = nearest): Dec[] => centsTo(rows, way(add('0', ...rows)));
