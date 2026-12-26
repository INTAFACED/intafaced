import type { Amount } from '../money.js';

/** A trade, by what was held of its market before and after it. */
export interface Piece {
  readonly coin: string;
  readonly before: Amount;
  readonly after: Amount;
}

/** Where a chain of trades begins, whatever order they are in. Null: it ends where it begins, so it can begin anywhere. */
function beginningOf(pieces: readonly Piece[]): Amount | null {
  const ends = pieces.map((p) => p.after);
  for (const { before } of pieces) {
    const i = ends.indexOf(before);
    if (i < 0) return before;
    ends.splice(i, 1);
  }
  return null;
}

/**
 * The venue keeps only the latest trades, and its list can begin in the middle of several that happened in one moment. Then the ones it has
 * forgotten lead to where the listed ones begin. One of ours that does not lead there was never forgotten: it is a doubled row, or never
 * happened at all. All of these are of that one moment.
 */
export function neverForgotten<T extends Piece>(listed: readonly Piece[], ours: readonly T[]): T[] {
  return [...new Set(ours.map((p) => p.coin))].flatMap((coin) => {
    const own = listed.filter((p) => p.coin === coin);
    let left = ours.filter((p) => p.coin === coin);
    // Nothing of this market is listed there, so nothing says where it has to lead.
    if (own.length === 0) return [];
    let to = beginningOf(own);
    if (to === null) return [];
    for (;;) {
      const next = left.find((p) => p.after === to);
      if (next === undefined) return left;
      left = left.filter((p) => p !== next);
      to = next.before;
    }
  });
}
