import { abs, max, min, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Move, PartMove, Purse, Worth } from './types.js';

/** Of two amounts that are possible, the smaller one makes the copy larger. Where nothing is a guess all of them are the same. */
export type MoneyAs = 'least' | 'middle' | 'most';
/** What their futures brought up to a moment, by their own trades. Only the difference of two of them says something. Null: a price is missing. */
export type Path = (atMs: number) => Amount | null;

/** Of what they had. What is smaller comes from the two lists being written some minutes apart, and from small gifts and fees. */
export const HARDLY = 50n;
/** Is more than this part of the account somewhere else, their futures may be only the other half of something. */
const ELSEWHERE = 10n;

interface Between {
  readonly least: Amount;
  readonly most: Amount;
  readonly sure: boolean;
}
interface Stretch {
  readonly from: Worth;
  readonly to: Worth;
  /** Money that came (above zero) or left without a line that says when. */
  readonly unplaced: Amount;
  /** What they made that their own trades don't explain. Null: nothing to compare with. */
  readonly unexplained: Amount | null;
}

/**
 * The money in one part of the account at any moment. The exchange's record has a point a day, or one a week for months ago. From one to the next it
 * is followed trade by trade, with what came and left at its own time, and the next point says whether that was all of it.
 *
 * What isn't explained is never placed by guess: then more than one amount is possible, and `sure` is false.
 */
export class Counted {
  private readonly stretches: readonly Stretch[];
  private readonly came: Came;

  constructor(
    private readonly worth: readonly Worth[],
    moves: readonly Move[],
    private readonly path: Path | null = null,
  ) {
    this.came = new Came(moves);
    this.stretches = worth.slice(1).flatMap((to, at) => {
      const from = worth[at];
      if (!from) return [];
      const made = to.made - from.made;
      const [begun, ended] = [path?.(from.atMs) ?? null, path?.(to.atMs) ?? null];
      const unexplained = begun === null || ended === null ? null : made - (ended - begun);
      return [{ from, to, unplaced: to.worth - from.worth - made - this.came.between(from.atMs, to.atMs).all, unexplained }];
    });
  }

  at(atMs: number): Between {
    const one = this.stretches.find(({ to }) => to.atMs > atMs);
    const [first, last] = [this.worth[0], this.worth.at(-1)];
    if (!one || one.from.atMs > atMs) {
      const known = one ? first : last;
      if (!known) return { least: ZERO, most: ZERO, sure: false };
      const came = this.came.between(Math.min(known.atMs, atMs), Math.max(known.atMs, atMs)).all;
      const [then, now] = [this.path?.(known.atMs) ?? null, this.path?.(atMs) ?? null];
      const made = then === null || now === null ? null : now - then;
      const there = known.worth + (one ? -came : came) + (made ?? ZERO);
      return { least: there, most: there, sure: !one && (this.path === null || made !== null) };
    }
    const { from, to, unplaced, unexplained } = one;
    const [begun, now, ended] = [this.path?.(from.atMs) ?? null, this.path?.(atMs) ?? null, this.path?.(to.atMs) ?? null];
    const came = this.came.between(from.atMs, atMs).all;
    const isFollowed = now !== null && (begun !== null || ended !== null);
    let there = from.worth + came;
    if (now !== null && begun !== null) there += now - begun;
    else if (now !== null && ended !== null) there += to.made - from.made - (ended - now);
    else there += part(one, to.made - from.made, atMs);
    let [least, most, sure] = [there, there, this.path === null || isFollowed];
    for (const rest of [unplaced, begun === null ? ZERO : (unexplained ?? ZERO)])
      if (isSmall(one, rest)) {
        const now = part(one, rest, atMs);
        [least, most] = [least + now, most + now];
      } else {
        [least, most] = [least + min(rest, ZERO), most + max(rest, ZERO)];
        sure = false;
      }
    return { least, most, sure };
  }

  /** What they had made up to a moment, by the record alone. */
  made(atMs: number): Amount {
    const one = this.stretches.find(({ to }) => to.atMs > atMs);
    if (!one || one.from.atMs > atMs) return (one?.from ?? this.worth.at(-1))?.made ?? ZERO;
    return one.from.made + part(one, one.to.made - one.from.made, atMs);
  }

  /** Whether so much came or left after one moment and up to another that a part worked out before it says nothing any more. */
  changed(afterMs: number, untilMs: number): boolean {
    return (
      this.came.between(afterMs, untilMs).either * HARDLY > this.at(untilMs).least ||
      this.stretches.some((one) => one.from.atMs < untilMs && one.to.atMs > afterMs && !isSmall(one, one.unplaced))
    );
  }

  /** From when on money was there that no transfer brought: the exchange takes it out of all dollars when a position is opened. */
  jumpsFrom(): number | null {
    return this.stretches.find((one) => !isSmall(one, one.unplaced))?.from.atMs ?? null;
  }

  points(): readonly Worth[] {
    return this.worth;
  }
}

/** The money that stood behind their futures at a moment. */
export class TheirMoney {
  private readonly futures: Counted | null;
  private readonly whole: Counted;
  /** From here on all dollars stood behind their futures, and the way back to it agrees with every point of the record. */
  private readonly togetherFromMs: number;
  private readonly purse: Purse;
  private readonly nowMs: number;
  private readonly known = new Map<number, Between>();
  /** What came and left of all dollars. */
  private readonly dollars: Told | null;

  constructor(
    {
      worth,
      moves,
      purse,
      openAtMs,
    }: { readonly worth: readonly Worth[]; readonly moves: readonly Move[]; readonly purse: Purse; readonly openAtMs: number },
    private readonly path: Path,
  ) {
    [this.purse, this.nowMs] = [purse, openAtMs];
    this.whole = new Counted(worth, moves, path);
    this.dollars = toldOf(purse.moves, 'dollars');
    const own = toldOf(purse.moves, 'futures');
    const points = purse.futures.filter(({ atMs }) => own !== null && atMs >= own.fromMs);
    this.futures = own === null || points.length === 0 ? null : new Counted(points, own.came.moves, path);
    this.togetherFromMs = purse.kept === 'together' ? this.togetherFrom() : Number.POSITIVE_INFINITY;
  }

  at(atMs: number, as: MoneyAs = 'least'): Amount {
    const { least, most } = this.between(atMs);
    const all = as === 'middle' ? (least + most) / 2n : as === 'least' ? least : most;
    return max(ZERO, all);
  }

  /** Whether all of it was established: which money it was, and how much. */
  sure(atMs: number): boolean {
    return this.between(atMs).sure;
  }

  changed(afterMs: number, untilMs: number): boolean {
    if (this.purse.kept !== 'together' || this.dollars === null) return (this.futures ?? this.whole).changed(afterMs, untilMs);
    return this.dollars.came.between(afterMs, untilMs).either * HARDLY > this.at(untilMs);
  }

  private between(atMs: number): Between {
    const known = this.known.get(atMs);
    if (known) return known;
    const [behind, all] = [this.behind(atMs), this.whole.at(atMs)];
    // Much of it somewhere else: then nobody knows what these trades were a part of, and by which of the two amounts to copy them.
    const isAll = (all.most - behind.least) * ELSEWHERE <= all.most;
    const now = isAll ? behind : { least: min(behind.least, all.least), most: max(behind.most, all.most), sure: false };
    this.known.set(atMs, now);
    return now;
  }

  /** What stood behind them, by all that says which money that is. */
  private behind(atMs: number): Between {
    const futures = this.futures?.at(atMs) ?? null;
    if (this.purse.kept === 'apart' && futures) return futures;
    const dollars = this.purse.kept === 'together' ? this.dollarsAt(atMs) : null;
    if (dollars !== null && atMs >= this.togetherFromMs) return { least: dollars, most: dollars, sure: true };
    const possible = [futures, dollars === null ? null : { least: dollars, most: dollars }, futures ? null : this.whole.at(atMs)].flatMap(
      (one) => (one ? [one] : []),
    );
    return { least: possible.map(({ least }) => least).reduce(min), most: possible.map(({ most }) => most).reduce(max), sure: false };
  }

  /** All dollars, back from what is there now. */
  private dollarsAt(atMs: number): Amount | null {
    if (this.purse.dollars === null || this.dollars === null || atMs < this.dollars.fromMs) return null;
    const [then, now] = [this.path(atMs), this.path(this.nowMs)];
    if (then === null || now === null) return null;
    return this.purse.dollars - (now - then) - this.dollars.came.between(atMs, Number.POSITIVE_INFINITY).all;
  }

  private togetherFrom(): number {
    const futures = this.futures;
    const since = futures?.jumpsFrom() ?? null;
    if (!futures || since === null) return Number.POSITIVE_INFINITY;
    // Never less than what was set aside for open positions, and never more than all they had. Before the last point that says otherwise something
    // is missing on the way back.
    const isOff = (point: Worth, isMost: boolean): boolean => {
      const dollars = this.dollarsAt(point.atMs);
      if (dollars === null) return true;
      const over = isMost ? dollars - point.worth : point.worth - dollars;
      return over * HARDLY > max(dollars, point.worth);
    };
    const off = [
      ...futures.points().filter((point) => isOff(point, false)),
      ...this.whole.points().filter((point) => isOff(point, true)),
    ].filter(({ atMs }) => atMs <= this.nowMs);
    return Math.max(since, ...off.map(({ atMs }) => atMs + 1));
  }
}

/** Moves in the order of their time, added up once: every run asks for them at every trade. */
class Came {
  readonly moves: readonly Move[];
  private readonly sums: { readonly all: Amount; readonly either: Amount }[] = [{ all: ZERO, either: ZERO }];

  constructor(moves: readonly Move[]) {
    this.moves = [...moves].sort((a, b) => a.atMs - b.atMs);
    let [all, either] = [ZERO, ZERO];
    for (const { worth } of this.moves) {
      all += worth;
      either += abs(worth);
      this.sums.push({ all, either });
    }
  }

  /** After one moment and up to another: what they come to, and what they come to when leaving counts like coming. */
  between(afterMs: number, untilMs: number): { readonly all: Amount; readonly either: Amount } {
    const [from, to] = [this.sums[this.upTo(afterMs)], this.sums[this.upTo(Math.max(afterMs, untilMs))]];
    return { all: (to?.all ?? ZERO) - (from?.all ?? ZERO), either: (to?.either ?? ZERO) - (from?.either ?? ZERO) };
  }

  /** How many of them were made up to a moment. */
  private upTo(atMs: number): number {
    let [low, high] = [0, this.moves.length];
    while (low < high) {
      const at = (low + high) >> 1;
      if ((this.moves[at]?.atMs ?? Number.POSITIVE_INFINITY) <= atMs) low = at + 1;
      else high = at;
    }
    return low;
  }
}

interface Told {
  /** From when on all of it is told. */
  readonly fromMs: number;
  readonly came: Came;
}
/** What came and left. Null: nothing of it is told. */
function toldOf(moves: readonly PartMove[] | null, which: 'futures' | 'dollars'): Told | null {
  if (moves === null) return null;
  const fromMs = moves.reduce((last, move) => (move[which] === null ? Math.max(last, move.atMs) : last), Number.NEGATIVE_INFINITY);
  const told = moves.flatMap(({ atMs, [which]: worth }) => (worth === null || atMs <= fromMs ? [] : [{ atMs, worth }]));
  return { fromMs, came: new Came(told) };
}
const isSmall = ({ from, to }: Stretch, rest: Amount): boolean => abs(rest) * HARDLY <= max(from.worth, to.worth);
/** Of an amount, what belongs to the time of a stretch that has passed. */
const part = ({ from, to }: Stretch, amount: Amount, atMs: number): Amount =>
  (amount * BigInt(atMs - from.atMs)) / BigInt(to.atMs - from.atMs);
