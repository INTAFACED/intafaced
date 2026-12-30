/**
 * MORE DOLLARS, OR A FRESH START: the plug's part for somebody who runs low where the money isn't real: `plug.runs`. Absent everywhere else.
 *
 * Dollars can be added to the account that stands there, while its trades and orders go on. They are money that came in, never profit. A fresh start opens another account behind the same wallet, with dollars of its own. The one before is put aside whole, with its trades and its
 * history, and can be brought back. No dollar goes from one to the other. Our service does it once, however often it is pressed.
 */
import type { Dec, Live, Time } from '../plug.ts';

export interface Run {
  readonly id: string;
  readonly began: Time;
  /** What it was given. Null: it is a copy of a public account. */
  readonly start: Dec | null;
  /** What we added since it began, while it went on. */
  readonly added: Dec;
  /** Its dollars and its open trades, also those of ideas that trade by themselves. Its coins are not in it. Null: not known right now. */
  readonly worth: Dec | null;
  /** What of `worth` lies with ideas that trade by themselves. Not there: nothing does. */
  readonly withIdeas?: { readonly worth: Dec | null };
  /** What trading made, after fees. What was added or taken out is not in it. */
  readonly made: Dec | null;
  readonly coins: readonly { readonly coin: string; readonly size: Dec }[];
  /** How many trades are open on it. They stand still while it is aside. */
  readonly open: number;
}

export interface RunsNow {
  readonly now: Run;
  /** Those that can be brought back, the one put aside last first. */
  readonly aside: readonly (Run & { readonly since: Time })[];
  /** What can be added at once, in whole dollars. */
  readonly add: { readonly least: Dec; readonly most: Dec };
  /** What a fresh one may begin with, in whole dollars. */
  readonly least: Dec;
  readonly most: Dec;
  /** Why this account can't be put aside right now, as a whole sentence. Null: it can. */
  readonly holds: string | null;
}

/** `unanswered`: nobody knows whether it happened. */
export interface RunsAnswer {
  readonly result: 'done' | 'refused' | 'unanswered';
  readonly words: string;
}

export interface RunsPart {
  /** Null: this account has nothing of the kind. */
  readonly now: Live<RunsNow | null>;
  /** Whole dollars, on top of what stands there. Nothing on the account is touched. */
  add(dollars: Dec): Promise<RunsAnswer>;
  /** Whole dollars. */
  begin(dollars: Dec): Promise<RunsAnswer>;
  back(id: string): Promise<RunsAnswer>;
}
