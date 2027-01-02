/** How a list of amounts adds up to the cent, and what a fee that isn't published yet does to it. */
import { centsTo, nearest, noLess } from '../../base/cents.ts';
import { abs, add, cmp, isDec, isZero, sub } from '../../base/dec.ts';
import { cut, savingsMoved } from '../../base/activity-amounts.ts';
import type { Dec } from '../../plug.ts';
import type { Line } from '../../plug/money.ts';
import { cash } from './figure.ts';
import { type Of, exact } from './cents.ts';

export const costs = (of: Of): string => cash(of && noLess(of));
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
type Sums = ReturnType<typeof madeIn>;
/** Without a complete result the figure is only what is known, never `made`. An empty subtotal can't say zero. Two known parts can genuinely cancel. */
export function knownSubtotal({ closed, funding, fees }: Sums): Dec | null {
  return [closed, funding, fees].every(isZero) ? null : add(closed, funding, fees);
}
const isSmall = (x: Dec): boolean => cmp(abs(x), '0.1') < 0;
/** A subtotal under a dime has more digits than cents. */
const inDigits = (figure: Dec): boolean => isSmall(figure) && cmp(figure, nearest(figure)) !== 0;
/**
 * The parts of a figure as they are written, so that they come to it. `figure` is as it is written itself. They take its rounding in cents, and one under a
 * dime keeps its digits instead: a small fee is never shown as none. Where the figure has more digits than cents, its parts have as many as it takes.
 */
function comeTo(parts: readonly Dec[], figure: Dec): readonly Dec[] {
  if (inDigits(figure)) {
    const to = (n: number): Dec[] => parts.map((x) => cut(x, n));
    return to([2, 4].find((n) => cmp(cut(add('0', ...to(n)), 2), figure) === 0) ?? 6);
  }
  const inFull = parts.filter(isSmall).map((x) => cut(x, 2)),
    cents = centsTo(
      parts.filter((x) => !isSmall(x)),
      nearest(sub(figure, add('0', ...inFull))),
    );
  return parts.map((x) => (isSmall(x) ? inFull : cents).shift()!);
}
/** The figure of Activity as it is written. `missing`: so many fees aren't known, and it is the known subtotal. */
const figureOf = (sums: Sums, missing: number): Dec => (missing ? cut(knownSubtotal(sums) ?? '0', 2) : sums.made);
const said = (x: Dec): string => booked(x, true, 6);
/** What closing and selling brought, funding and fees, as they come to that figure. */
export const partsIn = (sums: Sums, missing = 0): readonly string[] =>
  comeTo([sums.closed, sums.funding, sums.fees], figureOf(sums, missing)).map(said);
/** The same with the coins that were sold in a row of their own, the second. Funding and fees are in the cents that Activity says. */
export function rowsIn(sums: Sums, missing: number): readonly string[] {
  const figure = figureOf(sums, missing),
    both = [sub(sums.closed, sums.sold), sums.sold];
  if (inDigits(figure)) return comeTo([...both, sums.funding, sums.fees], figure).map(said);
  const [, ...costs] = comeTo([sums.closed, sums.funding, sums.fees], figure),
    left = sub(figure, add('0', ...costs));
  return [...comeTo(both, left), ...costs].map(said);
}
