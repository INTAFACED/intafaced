/**
 * How long each bar of "Markets today" is. One that ran far away from all others would leave them a pixel each, so it is cut: it reaches past every
 * bar that isn't, behind a break and with its number. All the others share one scale, those that rose and those that fell.
 */
export interface Scale {
  /** How much of the room under the names the bars that rose have, and how much of it one percent takes. */
  readonly up: number;
  readonly one: number;
  /** The largest that isn't cut. Every cut one is whole up to here. */
  readonly most: number;
  /** How many are cut, at each end of the row. */
  readonly cutUp: number;
  readonly cutDown: number;
}
/** Cut is what stands this many times over the next one, and no more of them than these: with more it is that kind of day. */
const AWAY = 2.5;
const MOST_CUT = 4;
/** For so many markets one may be cut. Among a few there is no usual one. */
const FOR_EACH = 8;

/** `moved`: every market, from the one that rose most to the one that fell most. */
export function scaleOf(moved: readonly number[]): Scale {
  const far = moved.map(Math.abs).sort((a, b) => b - a);
  let cut = 0;
  for (let k = 1; k <= Math.min(MOST_CUT, Math.floor(moved.length / FOR_EACH)); k++)
    if (far[k - 1]! >= AWAY * far[k]! && far[k]! > 0) cut = k;
  const most = far[cut] ?? 0;
  const isCut = (by: number): boolean => Math.abs(by) > most;
  const [cutUp, cutDown] = [moved.filter((by) => by > 0 && isCut(by)).length, moved.filter((by) => by < 0 && isCut(by)).length];
  const up = cutUp ? most : Math.max(moved[0] ?? 0, 0);
  const down = cutDown ? most : Math.max(-(moved.at(-1) ?? 0), 0);
  const all = up + down;
  return { up: all ? up / all : 0, one: all ? 1 / all : 0, most, cutUp, cutDown };
}
/** How far a cut one reaches into the room past the others: the largest all of it, each smaller one less. `at`: 0 is the largest of that end. */
export const reach = (at: number, cut: number): number => 1 - (0.5 * at) / cut;
