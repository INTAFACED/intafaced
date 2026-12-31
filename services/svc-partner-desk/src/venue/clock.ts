import { sure } from '@intafaced/feature-kit';
const MINUTE = 60_000;
/** One of the venue's servers can stand still for minutes. Among the answers of so many there is one that did not. */
const MINUTES = 6;
/** So many answers, over at least a minute: we take it that not all of them came from servers that are behind. */
const ENOUGH = 12;

/**
 * The venue's clock, from its own answers. An answer says what time it was somewhere between our question and its arrival, so from
 * the arrival on it is at least that. Counted from the question instead, one slow answer would put this clock ahead for good, and
 * trades would seem to have happened before their orders. Old answers are forgotten, because no two clocks run equally fast.
 */
export class VenueClock {
  /** For each minute of ours, how far the venue's clock is certainly ahead of ours: the most that any answer proved. */
  private ahead = new Map<number, number>();
  /** When the answers we remember arrived. */
  private answers: number[] = [];
  private last = Number.NEGATIVE_INFINITY;

  /**
   * `lagMs`: how old an answer of the venue may be. `floor`: a time that the venue's clock had certainly reached before we started, for
   * example that of the last order.
   */
  constructor(
    private readonly lagMs: number,
    private floor: number | null = null,
  ) {}

  startsAt(floor: number): void {
    this.floor = Math.max(this.floor ?? floor, floor);
  }

  /** When the last answer arrived. It and every other time of ours here is on `performance.now()`. */
  get heard(): number {
    return this.last;
  }

  note(venue: number, heard: number): void {
    const minute = Math.floor(heard / MINUTE);
    this.last = Math.max(this.last, heard);
    this.ahead.set(minute, Math.max(this.ahead.get(minute) ?? Number.NEGATIVE_INFINITY, venue - heard));
    for (const old of this.ahead.keys()) if (old <= minute - MINUTES) this.ahead.delete(old);
    this.answers = [...this.answers.filter((at) => at > heard - MINUTES * MINUTE), heard].slice(-200);
  }

  /** It is certainly no earlier than this at the venue. Null: nothing is known. */
  least(ours: number): number | null {
    if (this.ahead.size === 0) return this.floor;
    return Math.max(this.floor ?? Number.NEGATIVE_INFINITY, Math.floor(ours + Math.max(...this.ahead.values())));
  }

  /**
   * The latest that it can be at the venue, when `reckoned` is our estimate from its answers. Those can all come from one server that is
   * behind, right after a start or over one line that stays open. So this computer's own clock has a say, which does not depend on
   * theirs: if it is later, it counts, but never by more than an answer may be old. If it is wrong and late, some readings say nothing
   * for a while; if it is wrong and early, nothing changes. And until there are enough answers only the full five minutes are certain.
   */
  most(reckoned: number, wall: number): number {
    const enough = this.answers.length >= ENOUGH && sure(this.answers.at(-1)) - sure(this.answers[0]) >= MINUTE;
    return enough ? Math.min(Math.max(reckoned, Math.ceil(wall)), reckoned + this.lagMs) : reckoned + this.lagMs;
  }
}
