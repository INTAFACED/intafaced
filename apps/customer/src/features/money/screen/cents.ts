import { SCALE, dec, roundScaled, str, type Scaled } from '../../../data/decimal';
import type { Decimal } from '../../../data';

/** One amount a person reads, as money that goes from one sum into another. */
export interface Line {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly usd: Decimal | null;
}

/** Where a line comes from or goes to when no other amount on the page adds up with it there. */
export const PAGE = 'page';

const CENT = SCALE / 100n;
/** How far an amount is above the whole cent below it. */
const above = (value: Scaled) => ((value % CENT) + CENT) % CENT;

/** An amount under a cent that is written as none stays a hair from zero, which `num` writes as "<$0.01". */
const written = (cents: Scaled, exact: Scaled): Decimal => str(cents !== 0n || exact === 0n ? cents : exact < 0n ? -1n : 1n);

interface Edge {
  readonly key: string | null;
  readonly from: string;
  readonly to: string;
  readonly exact: Scaled;
  now: Scaled;
}
type Step = readonly [edge: Edge, way: 1n | -1n];

/**
 * The amounts of a page in whole cents, so that every sum equals its parts as they are written. Each amount is one of the two
 * whole cents around the exact one: never a cent or more away, and never on the other side of zero. An amount on a whole cent
 * stays. The first line is rounded as usual, and so is every later one that the lines before it leave free.
 *
 * What goes into a sum also leaves it, so an amount can move to a whole cent when others on a closed round move with it. Such a
 * round always exists: one amount alone between two cents would leave its sum between two cents as well.
 */
export function centsThatAddUp(lines: readonly Line[]): Map<string, Decimal> {
  const edge = (key: string | null, from: string, to: string, exact: Scaled): Edge => ({ key, from, to, exact, now: exact });
  const [first, ...later] = lines.flatMap(({ key, from, to, usd }) => {
    const exact = dec(usd);
    return exact === null ? [] : [edge(key, from, to, exact)];
  });
  if (first === undefined) return new Map();
  const left = new Map<string, Scaled>();
  for (const { from, to, exact } of [first, ...later]) {
    left.set(from, (left.get(from) ?? 0n) - exact);
    left.set(to, (left.get(to) ?? 0n) + exact);
  }
  // What the page doesn't show, such as an account that couldn't be read: the sum and its parts differ by it, and it says so.
  const rests = [...left].flatMap(([sum, exact]) => (sum === PAGE || exact === 0n ? [] : [edge(null, sum, PAGE, exact)]));
  const edges = [first, ...rests, ...later];

  const open = new Map<string, Set<Edge>>();
  for (const one of edges)
    if (above(one.now) !== 0n) for (const sum of [one.from, one.to]) open.set(sum, (open.get(sum) ?? new Set()).add(one));

  const wayBack = (start: Edge): Step[] => {
    const cameBy = new Map<string, Step>();
    const found = (sum: string) => {
      for (const next of open.get(sum) ?? []) {
        const step: Step = next.from === sum ? [next, 1n] : [next, -1n];
        const end = step[1] === 1n ? next.to : next.from;
        if (next === start || end === start.to || cameBy.has(end)) continue;
        cameBy.set(end, step);
        if (end === start.from) return true;
      }
      return false;
    };
    if (!found(start.to)) for (const sum of cameBy.keys()) if (found(sum)) break;
    const steps: Step[] = [];
    for (let step = cameBy.get(start.from); step; step = cameBy.get(step[1] === 1n ? step[0].from : step[0].to)) steps.push(step);
    return steps;
  };

  for (const one of edges) {
    while (above(one.now) !== 0n) {
      const up = roundScaled(one.exact, 2) > one.now ? 1n : -1n;
      const round: Step[] = [[one, 1n], ...wayBack(one)];
      const room = round.map(([each, way]) => (way === up ? CENT - above(each.now) : above(each.now)));
      const by = room.reduce((a, b) => (b < a ? b : a));
      for (const [each, way] of round) {
        each.now += up * way * by;
        if (above(each.now) === 0n) for (const sum of [each.from, each.to]) open.get(sum)?.delete(each);
      }
    }
  }
  return new Map(edges.flatMap(({ key, exact, now }) => (key === null ? [] : [[key, written(now, exact)] as const])));
}

/** The parts of one total, in whole cents that add up to that total rounded as usual. An unknown part stays unknown. */
export function partsThatAddUp(total: Decimal | null, parts: readonly (Decimal | null)[]): (Decimal | null)[] {
  if (total === null) return [...parts];
  const cents = centsThatAddUp([
    { key: 'total', from: PAGE, to: 'total', usd: total },
    ...parts.map((usd, i) => ({ key: String(i), from: 'total', to: PAGE, usd })),
  ]);
  return parts.map((_, i) => cents.get(String(i)) ?? null);
}

/**
 * A row in which `given` and `result` make `other`, such as cost, result and worth. The result is already in the cents it has in
 * the sums of the page, `given` is rounded as usual, and `other` follows, so it can be a cent and a half off. Where that would
 * put it below zero, `given` follows instead. A row whose exact amounts don't make each other is left as it is.
 */
export function rowThatAddsUp(
  row: { given: Decimal | null; result: Decimal | null; other: Decimal | null },
  resultInCents: Decimal,
): { given: Decimal | null; other: Decimal | null } {
  const [given, result, other, cents] = [dec(row.given), dec(row.result), dec(row.other), dec(resultInCents)];
  if (given === null || result === null || other === null || cents === null) return row;
  const off = given + result - other;
  if ((off < 0n ? -off : off) * 2n >= CENT) return row;
  const by = roundScaled(cents, 2);
  const follows = roundScaled(given, 2) + by;
  return follows >= 0n
    ? { given: row.given, other: written(follows, other) }
    : { given: written(roundScaled(other, 2) - by, given), other: row.other };
}
