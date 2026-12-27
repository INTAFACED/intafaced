/** What became of the trades that an account held at one moment, held against what it holds now. */
import type { Dec, Position } from '../plug.ts';
import type { ReplayHeld, ReplayPosition } from '../plug/replay.ts';
import { abs, cmp, div, isZero, sub } from './dec.ts';

export interface Became {
  readonly of: ReplayPosition;
  readonly left: Position | undefined;
  /** It is gone, or still on the same side. */ readonly same: boolean;
  /** How much larger or smaller it is, as a share of what it was. Null: it turned around. */ readonly change: Dec | null;
}
const far = (change: Dec | null): Dec => (change === null ? '2' : abs(change));
/** What changed most stands first, and what turned around before all of it. Null: every one of them stands as it was. */
export function becameOf(held: ReplayHeld, now: readonly Position[]): readonly Became[] | null {
  const rows = held.each
    .map(({ of }): Became => {
      const left = now.find((one) => one.market === of.symbol),
        same = !left || left.side === of.side;
      return { of, left, same, change: same ? div(sub(left?.size ?? '0', of.size), of.size, 'half-up') : null };
    })
    .sort((a, b) => cmp(far(b.change), far(a.change)));
  return rows.every((one) => one.change !== null && isZero(one.change)) ? null : rows;
}
