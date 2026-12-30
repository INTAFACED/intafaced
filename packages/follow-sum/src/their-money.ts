import { abs, max, min, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Move, Worth } from './types.js';

/** `most`: the larger of the two amounts that are possible, so the copy is the smaller one. Where the record settles it both are the same. */
export type MoneyAs = 'most' | 'least';

interface Stretch {
  readonly from: Worth;
  readonly to: Worth;
  readonly moves: readonly Move[];
  /** Money that came (above zero) or left without a line that says when. */
  readonly unplaced: Amount;
}
/** Of what they had. What is smaller comes from the two lists being written some minutes apart, and from small gifts and fees. */
export const HARDLY = 50n;

/**
 * All the money the trader had at a moment. The exchange's record has a point a day, or one a week or two for months ago, and between two of them it
 * tells how much they made and so how much came or left. Their list of deposits and withdrawals tells when. What they made in between is spread evenly.
 *
 * Money that came or left without a line is never placed by guess: then two amounts are possible, and `sure` is false.
 */
export class TheirMoney {
  private readonly stretches: readonly Stretch[];
  private readonly later: readonly Move[];

  constructor(
    private readonly worth: readonly Worth[],
    moves: readonly Move[],
  ) {
    const sorted = [...moves].sort((a, b) => a.atMs - b.atMs);
    this.stretches = worth.slice(1).flatMap((to, at) => {
      const from = worth[at];
      if (!from) return [];
      const inside = sorted.filter(({ atMs }) => atMs > from.atMs && atMs <= to.atMs);
      const moved = to.worth - from.worth - (to.made - from.made);
      return [{ from, to, moves: inside, unplaced: moved - sum(inside) }];
    });
    this.later = sorted.filter(({ atMs }) => atMs > (worth.at(-1)?.atMs ?? 0));
  }

  at(atMs: number, as: MoneyAs = 'most'): Amount {
    const [early, late] = this.both(atMs);
    // Nobody trades with nothing, so of two amounts the one that is there was it.
    if (early <= ZERO || late <= ZERO) return max(ZERO, max(early, late));
    return as === 'most' ? max(early, late) : min(early, late);
  }

  /** Whether the record settles how much it was. */
  sure(atMs: number): boolean {
    return this.at(atMs, 'most') === this.at(atMs, 'least') && atMs >= (this.worth[0]?.atMs ?? Infinity);
  }

  /** Whether so much money came or left after one moment and up to another that a part worked out before it says nothing any more. */
  changed(afterMs: number, untilMs: number): boolean {
    const inTime = ({ atMs }: Move): boolean => atMs > afterMs && atMs <= untilMs;
    const told = [...this.stretches.flatMap(({ moves }) => moves), ...this.later].filter(inTime);
    const untold = this.stretches.filter(({ from, to }) => from.atMs < untilMs && to.atMs > afterMs).filter((one) => !isSmall(one));
    const came = told.reduce((all, { worth }) => all + abs(worth), ZERO);
    return untold.length > 0 || came * HARDLY > this.at(untilMs);
  }

  /** What they had made up to a moment, by the same record. */
  made(atMs: number): Amount {
    const one = this.stretches.find(({ to }) => to.atMs > atMs);
    if (!one || one.from.atMs > atMs) return (one?.from ?? this.worth.at(-1))?.made ?? ZERO;
    return one.from.made + part(one, one.to.made - one.from.made, atMs);
  }

  private both(atMs: number): readonly [Amount, Amount] {
    const one = this.stretches.find(({ to }) => to.atMs > atMs);
    if (!one) {
      const now = (this.worth.at(-1)?.worth ?? ZERO) + sum(this.later.filter((move) => move.atMs <= atMs));
      return [now, now];
    }
    if (one.from.atMs > atMs) return [one.from.worth, one.from.worth];
    const placed = one.from.worth + sum(one.moves.filter((move) => move.atMs <= atMs)) + part(one, one.to.made - one.from.made, atMs);
    if (isSmall(one)) {
      const now = placed + part(one, one.unplaced, atMs);
      return [now, now];
    }
    return [placed + one.unplaced, placed];
  }
}

const isSmall = ({ from, to, unplaced }: Stretch): boolean => abs(unplaced) * HARDLY <= max(from.worth, to.worth);
const sum = (moves: readonly Move[]): Amount => moves.reduce((all, { worth }) => all + worth, ZERO);
/** Of an amount, what belongs to the time of a stretch that has passed. */
const part = ({ from, to }: Stretch, amount: Amount, atMs: number): Amount =>
  (amount * BigInt(atMs - from.atMs)) / BigInt(to.atMs - from.atMs);
