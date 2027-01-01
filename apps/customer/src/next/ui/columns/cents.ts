/**
 * Cents as the engine's own sentences say them, so that a figure in the list under a sentence is the same one: what a trade makes is never shown
 * better than it is, and what something costs never smaller.
 */
import { centsTo, nearest, noBetter, noLess } from '../../base/cents.ts';
import { abs, add, cmp, isDec, isZero, places, sub } from '../../base/dec.ts';
import { cut, savingsMoved } from '../../base/activity-amounts.ts';
import { money } from '../../base/format.ts';
import type { Dec } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';
import { cash } from './kit.tsx';

export { centsTo, cut };
type Of = Dec | null | undefined;
export const makes = (of: Of): string => cash(of && noBetter(of), true);
export const gets = (of: Of): string => cash(of && noBetter(of));
export const costs = (of: Of): string => cash(of && noLess(of));
/** What arrived for a coin, after the fee: the same figure on its line, on its page and on its receipt. A coin stands to its last digit. */
export const arrived = ({ amount, asset }: { amount: Dec; asset: string }): string =>
  asset === 'USDC' ? gets(amount) : `${money(amount, { places: places(amount) })} ${asset}`;
/** Dollars to the last digit that was typed: "$0.125" never stands there as "$0.13". */
export const exact = (x: Dec, plus = false): string => {
  const n = places(x);
  return cash(x, plus, n > 2 && n <= 6 ? n : 2);
};
/** One line of a list: money that moved stands to its last digit, as on its receipt, and what trading made in cents. */
export const listed = (what: string, x: Dec, plus = false): string =>
  what === 'deposit' || what === 'withdrawal' || what === 'transfer' ? exact(x, plus) : cash(x, plus);
/** The same for a line of Activity or Recent transfers. What a pool gives back is no round sum: it stands there in cents, and to its last digit once opened. */
export const listedLine = (l: Pick<Line, 'what' | 'savings'>, x: Dec, plus = false): string =>
  listed(l.what, l.savings ? savingsMoved(x) : x, plus);

/** Beside what it is now, what it is once this went through. Where only the exchange can say that, such as with orders on the other side, it says so. */
export const afterwards = (now: Of, after: Of): string => (now != null && after == null ? 'known once done' : cash(after));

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

/**
 * The lines of a list in whole cents, and one more for what none of them holds, so that together they come to the figure above it as it is written.
 * `exact` is that figure before it was rounded. Where the lines come to it by themselves only the roundings differ: they go into the lines, and there is no rest.
 */
export function withRest(lines: readonly Dec[], whole: Dec, exact: Dec): { lines: readonly Dec[]; rest: Dec | null } {
  if (cmp(abs(sub(exact, add('0', ...lines))), '0.005') < 0) {
    const near = centsTo(lines, whole);
    if (cmp(add('0', ...near), whole) === 0) return { lines: near, rest: null };
  }
  const each = lines.map((x) => nearest(x)),
    rest = sub(whole, add('0', ...each));
  return { lines: each, rest: isZero(rest) ? null : rest };
}
/** Keep the cents of a single trade where a group of trades can take the rounding in the same direction. */
export function groupedCents(groups: readonly { sum: Dec; all: { readonly length: number } }[], whole: Dec, exact: Dec) {
  const sums = groups.map((g) => g.sum);
  const rounded = sums.map((x) => nearest(x));
  const left = sub(whole, add('0', ...rounded));
  if (isZero(left) || cmp(add('0', ...sums), exact) !== 0) return withRest(sums, whole, exact);
  const eligible = groups.flatMap((g, i) => (g.all.length > 1 && cmp(g.sum, rounded[i]!) === cmp(left, '0') ? [i] : []));
  const target = add(left, ...eligible.map((i) => rounded[i]!));
  const shared = centsTo(
    eligible.map((i) => sums[i]!),
    target,
  );
  if (cmp(add('0', ...shared), target) !== 0) return withRest(sums, whole, exact);
  eligible.forEach((i, n) => {
    rounded[i] = shared[n]!;
  });
  return { lines: rounded, rest: null };
}
type Booked = {
  readonly missingFees?: number;
  readonly closed: Dec;
  readonly sold?: Dec;
  readonly funding: Dec;
  readonly fees: Dec;
  readonly cents: Dec;
};
/** How many amounts the exchange has booked and not told yet, and how a line and a sum say so. */
export const pendingIn = (days: readonly { readonly pending?: number }[]): number => days.reduce((n, day) => n + (day.pending ?? 0), 0);
export const PENDING = 'amount pending';
export const NOT_PUBLISHED = 'The exchange hasn’t published the rate yet. The amount appears here once it does.';
export const pendingNotice = (n: number): string => (n === 1 ? '1 amount pending' : `${n} amounts pending`);
const totalOf = (all: readonly Dec[]): Dec => add('0', ...all);
export const missingFees = (days: readonly Booked[]): number => days.reduce((n, day) => n + (day.missingFees ?? 0), 0);
export const feeNotice = (n: number): string => (n === 1 ? '1 network fee missing' : `${n} network fees missing`);
/** What some days made, and from what: always from the days themselves, so that the headline is their sum to the cent. */
export function madeIn(days: readonly Booked[]): { made: Dec; closed: Dec; sold: Dec; funding: Dec; fees: Dec } {
  const of = (part: (one: Booked) => Dec): Dec => totalOf(days.map(part));
  return {
    made: of((d) => d.cents),
    closed: of((d) => d.closed),
    sold: of((d) => d.sold ?? '0'),
    funding: of((d) => d.funding),
    fees: of((d) => d.fees),
  };
}
/** Without a complete result, never distribute its rounding across the known figures.
 * An empty subtotal can't say zero. Two known parts can genuinely cancel. */
export function knownSubtotal({ closed, funding, fees }: ReturnType<typeof madeIn>): Dec | null {
  return [closed, funding, fees].every(isZero) ? null : add(closed, funding, fees);
}
/** Beside a sum in cents its parts come to it as they are written. One under a dime keeps its digits instead: a small fee is never shown as none. */
export function partsIn({ made, closed, funding, fees }: ReturnType<typeof madeIn>): readonly string[] {
  const parts = [closed, funding, fees],
    small = parts.some((x) => !isZero(x) && cmp(abs(x), '0.1') < 0);
  if (!small) return centsTo(parts, made).map((x) => cash(x, true));
  const digits = sumDigits(parts, add(closed, funding, fees));
  return parts.map((x) => booked(x, true, digits));
}
