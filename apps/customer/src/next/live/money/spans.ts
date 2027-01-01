/** Two moments and what lies between them: of one wallet, and of several added up. A change, a sum since they last looked and a line are made of these. */
import { add, dec, sub, sumOf, ZERO, type Scaled } from '../../../data/decimal';
import type { Change, Dec, Missed, Point, Time } from '../../plug';
import { perObject } from '../store';
import { changeOf, HOLE, NOTHING, type Moment, type Parts } from './past';

export interface Span {
  readonly first: Moment;
  readonly last: Moment;
  readonly note: string | null;
  readonly misses?: true | Missed;
  /** What lies there now, while the moments are still those of before something moved that no list explains yet. */
  readonly lies?: Scaled;
}
export const changeIn = perObject(({ first, last, note, misses }: Span): Change => ({
  ...changeOf(first, last, note),
  ...(misses === undefined ? {} : { misses }),
}));

type Each = NonNullable<Moment['each']>;
/** Coin by coin, where every one of them can tell it so. */
function eachIn(all: readonly Moment[]): Pick<Moment, 'each'> {
  const sums: Record<string, Each[string]> = {};
  for (const { each } of all) {
    if (!each) return {};
    for (const [name, one] of Object.entries(each)) {
      const was = sums[name];
      sums[name] = was
        ? {
            ...one,
            worth: add(was.worth, one.worth),
            put: add(was.put, one.put),
            into: add(was.into, one.into),
            fees: add(was.fees, one.fees),
          }
        : one;
    }
  }
  return { each: sums };
}
const PARTS = Object.keys(NOTHING) as readonly (keyof Parts)[];
/**
 * One moment of all their wallets. What went from one of them to another since then counts where it is now, for then it was theirs just as much: with it
 * every wallet is worth what it was and neither "came in" nor "went out" has it. `flying`: what has left one and isn't in the other yet.
 */
export function momentOf(all: readonly Moment[], flying: Scaled): Moment {
  const sum = (of: keyof Parts | 'worth') => sumOf(all.map((one) => one[of]));
  const crossed = sum('crossed');
  return {
    ...(Object.fromEntries(PARTS.map((of) => [of, sum(of)])) as unknown as Parts),
    apart: sub(sum('apart'), crossed),
    crossed: ZERO,
    t: Math.min(...all.map((one) => one.t)),
    worth: sumOf([sum('worth'), crossed, flying]),
    ...eachIn(all),
  };
}
/** Each sentence once, in the order in which they come. */
export const notesIn = (all: readonly (string | null | undefined)[]): string | null => {
  const left: string[] = [];
  for (const one of all) if (one && !left.some((said) => said.includes(one))) left.push(one);
  return left.length > 0 ? left.join(' ') : null;
};
function missesIn(all: readonly Span[]): Pick<Span, 'misses'> {
  const missed = all.flatMap(({ misses }) => (misses === undefined ? [] : [misses]));
  if (missed.length === 0) return {};
  if (missed.includes(true)) return { misses: true };
  const [first, ...more] = missed as readonly Missed[];
  if (more.length === 0) return { misses: first! };
  const from = missed.map((one) => (one as Missed).from);
  return { misses: { from: from.includes(null) ? null : Math.max(...(from as readonly Time[])), trade: null } };
}
export const spanOf = (all: readonly Span[], flying: Scaled): Span => ({
  first: momentOf(
    all.map((one) => one.first),
    flying,
  ),
  last: {
    ...momentOf(
      all.map((one) => one.last),
      flying,
    ),
    t: Math.max(...all.map((one) => one.last.t)),
  },
  note: notesIn(all.map((one) => one.note)),
  ...missesIn(all),
});

/** What one wallet was worth at a moment, with what went over to it or from it since. Before its first moment it is worth what it was then. */
function worthThen(moments: readonly Moment[], at: Time): Scaled {
  const worth = (one: Moment) => add(one.worth, one.crossed);
  const next = moments.findIndex((one) => one.t >= at);
  if (next < 0) return worth(moments.at(-1)!);
  const [a, b] = [moments[next - 1], moments[next]!];
  if (!a || b.t === at) return worth(b);
  const [from, to] = [worth(a), worth(b)];
  return add(from, (sub(to, from) * BigInt(Math.round(at - a.t))) / BigInt(Math.max(1, Math.round(b.t - a.t))));
}
/**
 * The line of all their wallets: at each moment that any of them knows. `hole`: where one of them knows nothing for longer than that, nobody knows the sum.
 * A wallet whose record only begins later is no hole: until then it was worth what it was at that moment.
 */
export function lineOf(
  all: readonly { readonly moments: readonly Moment[]; readonly stopped: string | null }[],
  flying: Scaled,
  hole: number,
): readonly { readonly t: Time; readonly worth: Scaled }[] {
  const known = all.filter((one) => one.moments.length > 0);
  if (known.length === 0) return [];
  const lines = known.map((one) => one.moments);
  // what lay in that one before then nobody knows
  const from = Math.max(-Infinity, ...known.flatMap(({ moments, stopped }) => (stopped === null ? [] : [moments[0]!.t])));
  const now = Math.max(...lines.map((one) => one.at(-1)!.t));
  const times = [...new Set([...lines.flatMap((one) => one.slice(0, -1).map(({ t }) => t)), now])].sort((a, b) => a - b);
  const inHole = (at: Time) =>
    lines.some((one) => {
      const next = one.findIndex(({ t }) => t >= at);
      return next > 0 && one[next]!.t !== at && one[next]!.t - one[next - 1]!.t > hole;
    });
  return times
    .filter((at) => at === now || (at >= from && !inHole(at)))
    .map((t) => ({ t, worth: sumOf([flying, ...lines.map((one) => worthThen(one, t))]) }));
}
export const pointsIn = (line: ReturnType<typeof lineOf>, shown: (worth: Scaled) => Dec): readonly Point[] =>
  line.map(({ t, worth }) => ({ t, v: Number(shown(worth)) }));

/** The holes of each range, for whoever lays several wallets side by side. */
export { HOLE };
export const isAbout = (a: Scaled, b: Scaled): boolean => {
  const [apart, size] = [sub(a, b), b < ZERO ? -b : b];
  // a coin that is on its way is worth a little more or less at each price
  const most = add(dec('0.01')!, size / 50n);
  return apart <= most && -apart <= most;
};
