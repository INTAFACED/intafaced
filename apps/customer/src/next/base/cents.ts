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
import { add, cmp, fromAtoms, mul, round, sub, toAtoms, type Rounding } from './dec.ts';
import { money } from './format.ts';
import type { Dec } from '../plug.ts';

export const noBetter = (a: Dec): Dec => round(a, 2, 'floor');
export const noLess = (a: Dec): Dec => round(a, 2, 'ceil');
export const nearest = (a: Dec): Dec => round(a, 2, 'half-up');

/** One cent in the exact whole numbers that `live/` counts in: 10^-18 of a dollar each, as `toAtoms` gives them. */
export const CENT = 10n ** 16n;
const over = (a: bigint): bigint => ((a % CENT) + CENT) % CENT;
/** The same three on those numbers. */
export const centsDown = (a: bigint): bigint => a - over(a);
export const centsUp = (a: bigint): bigint => -centsDown(-a);
export const centsNear = (a: bigint): bigint => (a < 0n ? -centsNear(-a) : centsDown(a + CENT / 2n));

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

/** One part of a sum. `last`: the higher it is, the later the part is touched, for a figure that also stands somewhere by itself. */
export interface Part {
  readonly of: bigint;
  readonly last: number;
}
/**
 * The parts of a sum in whole cents, so that together they are exactly `whole`. Each goes to its nearest cent, and what is then missing goes, a cent at a time,
 * where the rounding was closest. Never to a part that is nothing, and none is written a whole cent beside what it is while another can take it. A part that
 * reads as $0.00 gets a cent, and one of a single cent loses it, only after every other one: a millionth would stand there as money.
 */
export function sharedCents(parts: readonly Part[], whole: bigint): bigint[] {
  const out = parts.map(({ of }) => centsNear(of));
  for (let left = whole - out.reduce((a, b) => a + b, 0n); left !== 0n;) {
    const step = left > 0n ? CENT : -CENT;
    let best: { at: number; rank: number; last: number; off: bigint } | null = null;
    for (const [at, { of, last }] of parts.entries()) {
      const next = out[at]! + step;
      if (of === 0n || (of > 0n ? next < 0n : next > 0n)) continue;
      const off = step > 0n ? of - out[at]! : out[at]! - of,
        rank = off <= 0n ? 2 : centsNear(of) === 0n || next === 0n ? 1 : 0;
      if (best === null || (rank !== best.rank ? rank < best.rank : last !== best.last ? last < best.last : off > best.off))
        best = { at, rank, last, off };
    }
    if (best === null) break;
    out[best.at] = out[best.at]! + step;
    left -= step;
  }
  return out;
}
/** The same for amounts as text, where no part comes before another. More than a cent for each is no rounding: these aren't all its parts, and each keeps its own. */
export function centsTo(parts: readonly Dec[], whole: Dec): Dec[] {
  const near = parts.map(nearest),
    left = toAtoms(sub(whole, add('0', ...near)));
  if ((left < 0n ? -left : left) > BigInt(parts.length) * CENT) return near;
  return sharedCents(
    parts.map((of) => ({ of: toAtoms(of), last: 0 })),
    toAtoms(whole),
  ).map(fromAtoms);
}
/** The rows of one list in cents that come to its total, as `way` writes that: whoever shows both takes both from here. */
export const centsOf = (rows: readonly Dec[], way: (a: Dec) => Dec = nearest): Dec[] => centsTo(rows, way(add('0', ...rows)));
