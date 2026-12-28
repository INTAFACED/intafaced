/** Where a line gains and where it loses. By itself, because the phone draws it too and needs nothing else of the big line's ink. */
export interface Bend {
  move: number;
  change: number;
}
/**
 * The line in pieces that are each a gain or a loss from end to end, cut where it crosses zero: a gain is green and a loss red on every side of now. A
 * short gains when prices fall. `up` is null where nothing changes.
 */
export function gainsIn(list: readonly Bend[]): readonly { up: boolean | null; part: readonly Bend[] }[] {
  const out: { up: boolean | null; part: Bend[] }[] = [];
  const add = (up: boolean | null, a: Bend, b: Bend): void => {
    const last = out.at(-1);
    if (last && last.up === up) last.part.push(b);
    else out.push({ up, part: [a, b] });
  };
  for (let i = 1; i < list.length; i++) {
    const [a, b] = [list[i - 1]!, list[i]!];
    if (a.change * b.change < 0) {
      const zero = { move: a.move + ((b.move - a.move) * a.change) / (a.change - b.change), change: 0 };
      add(a.change > 0, a, zero);
      add(b.change > 0, zero, b);
    } else add(a.change || b.change ? (a.change || b.change) > 0 : null, a, b);
  }
  return out;
}
