/** The words under the line where money came in. */
import { add, cmp, round, toPixel } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';
import { dollars } from '../sheet/figures.ts';

/** So far apart two of them stand at least, and so far from the mark they belong to. */
export const APART = 6;
/** Nearer than this to the edge of the page none begins. */
const EDGE = 20;
export interface Came {
  /** Where its mark stands. */ x: number;
  amount: Dec;
}
export interface Words {
  said: string;
  from: number;
  to: number;
}
/** One sum for several is exact to the cent. One amount alone stays in whole dollars, as everything on this line. */
const saidOf = (of: readonly Came[]): string => {
  if (of.length === 1) return `${dollars(toPixel(of[0]!.amount), 0, true)} added`;
  const sum = of.reduce<Dec>((all, one) => add(all, one.amount), '0');
  return `${dollars(sum, cmp(sum, round(sum, 0, 'floor')) ? 2 : 0, true)} added`;
};
/**
 * Beside its mark, or before it where the line ends. Those that would be written on top of each other say one sum under all their marks (#18812).
 * `end`: where the line ends. `wide`: how wide the words are drawn.
 */
export function cameWords(came: readonly Came[], end: number, wide: (said: string) => number): readonly Words[] {
  const groups = came.toSorted((a, b) => a.x - b.x).map((one) => [one]),
    lay = (of: readonly Came[]): Words => {
      const said = saidOf(of),
        w = wide(said),
        first = of[0]!.x + APART,
        last = of.at(-1)!.x,
        from = Math.max(EDGE, last > end - 70 || first + w > end ? last - APART - w : first);
      return { said, from, to: from + w };
    };
  for (;;) {
    const words = groups.map(lay),
      // One that is written before its mark can reach back over more than its neighbour.
      at = words.findIndex((a, i) => i > 0 && words.slice(0, i).some((b) => a.from < b.to + APART && b.from < a.to + APART));
    if (at < 0) return words;
    groups.splice(at - 1, 2, [...groups[at - 1]!, ...groups[at]!]);
  }
}
