/** Money that came or went, in the words under Home's line. */
import { add, cmp, neg, round, sign, toPixel } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import { dollars } from '../sheet/figures.ts';

/** One sum for several is exact to the cent. One amount alone stays in whole dollars, as everything on this line. What went out is below zero. */
export function cameSaid(amounts: readonly Dec[]): string {
  if (amounts.length === 1) return `${dollars(toPixel(amounts[0]!), 0, true)} ${sign(amounts[0]!) < 0 ? 'taken out' : 'added'}`;
  const sum = (of: readonly Dec[], word: string): string[] => {
    const all = add('0', ...of),
      size = sign(all) < 0 ? neg(all) : all;
    return of.length ? [`${dollars(all, cmp(size, round(size, 0, 'floor')) ? 2 : 0, true)} ${word}`] : [];
  };
  return [
    ...sum(
      amounts.filter((a) => sign(a) >= 0),
      'added',
    ),
    ...sum(
      amounts.filter((a) => sign(a) < 0),
      'taken out',
    ),
  ].join(', ');
}

export interface Moved {
  /** Where its mark stands. */ x: number;
  amount: Dec;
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
      const said = cameSaid(of.map((m) => m.amount)),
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
