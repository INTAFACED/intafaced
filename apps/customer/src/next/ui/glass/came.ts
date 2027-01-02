/** Money that came or went, in the words under Home's line. */
import { nearest } from '../../base/cents.ts';
import { add, cmp, isZero, round, sign } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import { dollars } from '../sheet/figures.ts';

/** Money that crossed: in dollars, below zero when it went out. Null: a coin of which nobody knows what it was worth. */
export interface Crossing {
  amount: Dec | null;
  out?: boolean;
}
/** To the cent, and without cents where there are none. A coin that no sum can count is said beside it. */
export function cameSaid(all: readonly Crossing[]): string {
  const side = (of: readonly Crossing[], word: string): string[] => {
    const known = of.flatMap(({ amount }) => amount ?? []),
      coins = of.length - known.length,
      sum = add('0', ...known),
      cents = nearest(sum),
      whole = cmp(cents, round(cents, 0, 'floor')) === 0;
    return [
      ...(known.length ? [`${isZero(cents) ? 'less than a cent' : dollars(sum, whole ? 0 : 2, true)} ${word}`] : []),
      ...(coins ? [`${coins === 1 ? 'a coin' : `${coins} coins`} of unknown worth ${word}`] : []),
    ];
  };
  const isOut = ({ amount, out }: Crossing): boolean => (amount === null ? !!out : sign(amount) < 0);
  return [
    ...side(
      all.filter((one) => !isOut(one)),
      'added',
    ),
    ...side(all.filter(isOut), 'taken out'),
  ].join(', ');
}

export interface Moved extends Crossing {
  /** Where its mark stands. */ x: number;
}
export interface Told {
  said: string;
  from: number;
}
/** So far apart two of them stand at least. */
const APART = 10,
  /** So far from the mark they belong to. */ BESIDE = 6;
/**
 * Beside their mark and in the same order, never over `taken` (the lowest value) or over each other: what has no place of its own is one sum with its
 * neighbour (#19044). Where the line ends there may be no room on either side: then the words reach past now, or stand before the lowest value.
 * `gut` and `end`: where the line begins and ends. `most`: how far words may reach. `wide`: how wide they are drawn.
 */
export function movedWords(
  moved: readonly Moved[],
  {
    gut,
    end,
    most,
    taken,
    wide,
  }: { gut: number; end: number; most: number; taken: readonly { from: number; to: number }[]; wide: (said: string) => number },
): readonly Told[] {
  const groups = moved.toSorted((a, b) => a.x - b.x).map((one) => [one]);
  again: for (;;) {
    const out: (Told & { to: number; i: number })[] = [];
    for (const [i, of] of groups.entries()) {
      const said = cameSaid(of),
        w = wide(said),
        first = of[0]!.x,
        last = of.at(-1)!.x,
        free = (to: number) => (from: number) => from >= gut && from + w < to && !taken.some((t) => from < t.to && from + w > t.from),
        // Beside all of its marks, or between them when there is no room outside.
        near = [last + BESIDE, first - BESIDE - w, first + BESIDE, last - BESIDE - w],
        fits = [...near.filter(free(end)), ...near.filter(free(most)), ...taken.map((t) => t.from - APART - w).filter(free(end))],
        clear = fits.find((from) => from >= (out.at(-1)?.to ?? -Infinity) + APART);
      if (clear !== undefined) out.push({ said, from: clear, to: clear + w, i });
      else if (fits.length) {
        const by = out.at(-1)!.i;
        groups.splice(by, i - by + 1, groups.slice(by, i + 1).flat());
        continue again;
      }
    }
    return out.map(({ said, from }) => ({ said, from }));
  }
}
