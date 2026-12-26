import type { Amount } from '@intafaced/money-math';
import { sure } from '@intafaced/feature-kit';

/** One trade as a step from one position to the next, both in the venue's own words. */
export interface Step {
  readonly from: Amount;
  readonly to: Amount;
}
/** A trade as the venue lists it. */
export interface Listed extends Step {
  readonly id: string;
  /** The time it carries, on the same clock as the positions. */
  readonly time: number;
}
/**
 * What is certain about a trade beside its time: that it was stored before the order was made, or belongs to an order that was sent after it.
 */
export type Side = 'before' | 'doubtful' | 'after';
export interface Trade extends Listed {
  readonly side: Side;
}
/** What the account held at a moment that the venue itself named. */
export interface Seen {
  readonly at: number;
  readonly position: Amount;
}

/**
 * Whether the listed trades of one market are all there were. `missing`: they cannot be, at least one is not listed. `unclear`: they can be, and
 * it can be otherwise just as well.
 */
export type Fit = 'fits' | 'missing' | 'unclear';

/** All trades of one millisecond. Among them only the positions say which came first. */
interface Moment {
  readonly time: number;
  readonly trades: readonly Trade[];
  /** Every position from which they all can be gone through, each once, and where that ends. */
  readonly ways: readonly { readonly start: Amount; readonly end: Amount }[];
}

/** Going through each step once is possible from one position to another, or, when it comes back to where it began, from any on the way. */
function waysThrough(steps: readonly Step[]): Moment['ways'] {
  const balance = new Map<Amount, number>();
  const next = new Map<Amount, Amount[]>();
  const link = (a: Amount, b: Amount) => {
    const list = next.get(a);
    if (list) list.push(b);
    else next.set(a, [b]);
  };
  for (const { from, to } of steps) {
    balance.set(from, (balance.get(from) ?? 0) + 1);
    balance.set(to, (balance.get(to) ?? 0) - 1);
    link(from, to);
    link(to, from);
  }
  const reached = new Set<Amount>([sure(steps[0]).from]);
  const open = [...reached];
  for (let at = open.pop(); at !== undefined; at = open.pop())
    for (const to of next.get(at) ?? [])
      if (!reached.has(to)) {
        reached.add(to);
        open.push(to);
      }
  if (reached.size !== balance.size) return [];
  const loose = [...balance].filter(([, n]) => n !== 0);
  if (loose.length === 0) return [...balance.keys()].map((position) => ({ start: position, end: position }));
  const start = loose.find(([, n]) => n === 1)?.[0];
  const end = loose.find(([, n]) => n === -1)?.[0];
  return loose.length === 2 && start !== undefined && end !== undefined ? [{ start, end }] : [];
}

/** So much earlier than it happened a trade could be stamped at most, and so much later, if the two clocks did not agree after all. */
const [EARLY_MS, LATE_MS] = [60_000, 2_000];

/**
 * The trades have one sequence. It is given by their times, and inside one millisecond by the positions that each of them names. So a trade is
 * never moved to another place to make the positions fit: that would only hide that one is missing.
 *
 * Every position that was seen has to be the one to which exactly the trades up to its moment lead. `seen` begins with what the account held
 * just before the order was sent. That can be some seconds old, and a trade in those seconds counts like any other.
 *
 * Both rest on the test network, 25 December 2026. 17,916 trades of 14 accounts, 14,804 steps from one millisecond to the next: none out of
 * sequence. And 430 positions of accounts that traded all the time, with 926 changes: each was exactly what the trades up to its
 * millisecond add up to. If it only fits when these clocks are allowed to differ, it is `unclear`.
 */
export function fits(trades: readonly Trade[], seen: readonly Seen[]): Fit {
  const before = sure(seen[0]);
  const after = seen.slice(1).sort((a, b) => a.at - b.at);
  if (trades.length === 0) return after.every(({ position }) => position === before.position) ? 'fits' : 'missing';
  const moments: Moment[] = [];
  const sorted = [...trades].sort((a, b) => a.time - b.time);
  for (let from = 0; from < sorted.length;) {
    let to = from + 1;
    while (to < sorted.length && sure(sorted[to]).time === sure(sorted[from]).time) to += 1;
    const some = sorted.slice(from, to);
    moments.push({ time: sure(some[0]).time, trades: some, ways: waysThrough(some) });
    from = to;
  }
  // Where it is after so many of these moments. Only the first one can begin at more than one position.
  const paths = sure(moments[0])
    .ways.map(({ start, end }) => [start, end])
    .filter((path) =>
      moments.slice(1).every(({ ways }) => {
        const way = ways.find(({ start }) => start === path.at(-1));
        if (way) path.push(way.end);
        return way !== undefined;
      }),
    );
  // What is certain about the order: it was sent after every one of these trades, and before every one of those.
  const earliest = moments.findLastIndex((m) => m.trades.some((t) => t.side === 'before')) + 1;
  const firstAfter = moments.findIndex((m) => m.trades.some((t) => t.side === 'after'));
  const latest = firstAfter < 0 ? moments.length : firstAfter;
  /** After how many moments each position can have been seen. They are gone through in their sequence, and none lies before the last one. */
  const agree = (path: readonly Amount[], early: number, late: number): boolean => {
    let reached = 0;
    return [before, ...after].every(({ at, position }, n) => {
      const least = moments.filter((m) => m.time + early < at).length;
      const most = moments.filter((m) => m.time <= at + late).length;
      const [from, to] = n === 0 ? [Math.max(least, earliest), Math.min(most, latest)] : [Math.max(least, reached), most];
      const found = path.findIndex((held, k) => k >= from && k <= to && held === position);
      if (found >= 0) reached = found;
      return found >= 0;
    });
  };
  if (paths.some((path) => agree(path, 0, 0))) return 'fits';
  return paths.some((path) => agree(path, EARLY_MS, LATE_MS)) ? 'unclear' : 'missing';
}

/** What is certain about each listed trade of an order's market. */
export const sidesOf = (listed: readonly Listed[], ours: (id: string) => Side | undefined): Trade[] =>
  listed.map((f) => ({ ...f, side: ours(f.id) ?? 'doubtful' }));
