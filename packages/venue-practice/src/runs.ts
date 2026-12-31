import { compare, max, parseAmount, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type {
  PracticeRun,
  PracticeRunAdd,
  PracticeRunBack,
  PracticeRunsRefusal,
  PracticeRunStart,
  UserVenuePracticeRuns,
} from '@intafaced/venue-contracts';
import type { AccountState } from './account.js';

/** What there is to begin with at most. */
const MOST_START = parseAmount('1000000');
/** What comes on top at once, while the account goes on. */
const [LEAST_ADDED, MOST_ADDED] = [parseAmount('100'), parseAmount('1000000')];
/** A deposit that the chain has shown for longer than this and that isn't credited won't be. Nobody is held up by it for good. */
const LANDS_MS = 10 * 60_000;

/** Whether a deposit that the chain shows is still on its way into the account. */
export const lands = (landing: Date | null, now: number): boolean => landing !== null && now - landing.getTime() < LANDS_MS;

/** One account of a person, as far as it matters for leaving it. */
export interface RunSeen {
  readonly state: AccountState;
  /** They traded on it or moved money. */
  readonly traded: boolean;
  /** Dollars are on their way to it or from it. `landing`: when a deposit was first seen that isn't credited yet. */
  readonly moving: boolean;
  readonly landing: Date | null;
  /** A position is open or an order waits on an account beside it. */
  readonly openBeside: boolean;
  /** The account that a copy took the place of. Null: this is no copy. */
  readonly before: number | null;
}
interface Turn {
  /** The accounts of theirs that can be brought back from now on. */
  readonly keeps: readonly number[];
}
export interface RunsDeps {
  readonly now: () => number;
  /** The number of the account that stands here for this person. */
  readonly standing: (owner: string) => number;
  readonly seen: (no: number) => RunSeen;
  readonly told: (seen: RunSeen) => PracticeRun;
  readonly kept: (owner: string) => readonly { readonly no: number; readonly keptAt: Date }[];
  /** The moment it came to stand there. */
  readonly since: (no: number) => number;
  /** What this person begins with here. */
  readonly least: (owner: string) => Amount;
  /** How many times this account was given dollars on top. */
  readonly grants: (no: number) => number;
  readonly give: (no: number, nth: number, amount: Amount) => void;
  readonly fresh: (no: number, start: Amount, turn: Turn) => void;
  readonly back: (no: number, to: number, turn: Turn) => void;
}

/**
 * A fresh start, and the way back. Each is one change of the file. `turn` is its key: it names the account that stands there and the moment it came to
 * stand there. So a second press, another tab, or a call that is sent again long after finds another turn, and nothing happens.
 */
export class PracticeRuns {
  constructor(private readonly deps: RunsDeps) {}

  view(owner: string, refused: PracticeRunsRefusal | null = null): UserVenuePracticeRuns {
    const no = this.deps.standing(owner);
    const seen = this.deps.seen(no);
    const least = this.deps.least(owner);
    return {
      stands: String(no),
      turn: this.turnOf(no),
      now: this.deps.told(seen),
      kept: this.deps.kept(owner).map(({ no: one, keptAt }) => ({ ...this.deps.told(this.deps.seen(one)), keptAt })),
      least,
      most: max(least, MOST_START),
      add: { nth: this.deps.grants(no), least: LEAST_ADDED, most: MOST_ADDED },
      holds: this.holds(seen),
      refused,
    };
  }

  /** `coming`: a deposit of theirs is sent, and no account has it yet. It belongs to the one that stands there. */
  start(owner: string, { turn, start }: PracticeRunStart, coming = false): UserVenuePracticeRuns {
    const no = this.deps.standing(owner);
    if (this.turnOf(no) !== turn) return this.view(owner);
    const least = this.deps.least(owner);
    if (start % SCALE !== ZERO || compare(start, least) < 0 || compare(start, max(least, MOST_START)) > 0)
      return this.view(owner, 'not_an_amount');
    const holds = this.holds(this.deps.seen(no), coming);
    if (holds) return this.view(owner, holds);
    this.deps.fresh(no, start, { keeps: this.keepsOf(no) });
    return this.view(owner);
  }

  /** Dollars on top, whatever is open or on its way: nothing is left behind, and what trading made stays what it was. */
  add(owner: string, { turn, nth, amount }: PracticeRunAdd): UserVenuePracticeRuns {
    const no = this.deps.standing(owner);
    if (this.turnOf(no) !== turn || this.deps.grants(no) !== nth) return this.view(owner);
    if (amount % SCALE !== ZERO || compare(amount, LEAST_ADDED) < 0 || compare(amount, MOST_ADDED) > 0)
      return this.view(owner, 'not_an_amount');
    this.deps.give(no, nth, amount);
    return this.view(owner);
  }

  back(owner: string, { turn, run }: PracticeRunBack, coming = false): UserVenuePracticeRuns {
    const no = this.deps.standing(owner);
    if (this.turnOf(no) !== turn) return this.view(owner);
    // only out of their own: a number of somebody else is never among them
    const to = this.deps.kept(owner).find((one) => String(one.no) === run);
    if (!to) return this.view(owner, 'not_kept');
    const holds = this.holds(this.deps.seen(no), coming);
    if (holds) return this.view(owner, holds);
    this.deps.back(no, to.no, { keeps: this.keepsOf(no) });
    return this.view(owner);
  }

  private turnOf(no: number): string {
    return `${no}-${this.deps.since(no)}`;
  }

  /** Nothing stands still by surprise: what is open is ended by the person, and what is on its way arrives first. */
  private holds({ state, moving, landing, openBeside }: RunSeen, coming = false): UserVenuePracticeRuns['holds'] {
    if (state.positions.size > 0 || state.orders.size > 0 || openBeside) return 'still_open';
    // The coins behind it would stand where nobody sells them in time, and the interest where nobody counts it.
    if (state.loan && state.loan.owed > ZERO) return 'still_owed';
    return coming || moving || lands(landing, this.deps.now()) || state.owed.length > 0 || state.liquidating.size > 0
      ? 'money_on_its_way'
      : null;
  }

  /** What stood here, and behind a copy also what it took the place of. One that nobody ever used is nothing to come back to. */
  private keepsOf(no: number): number[] {
    const keeps: number[] = [];
    for (let one: number | null = no; one !== null && !keeps.includes(one);) {
      const { traded, before }: RunSeen = this.deps.seen(one);
      if (traded || before !== null) keeps.push(one);
      one = before;
    }
    return keeps;
  }
}
