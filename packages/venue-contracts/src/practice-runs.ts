import type { Amount } from '@intafaced/ledger-client/money';

/**
 * A person's play-money accounts, one after the other. One of them stands behind their address. A fresh start opens the next one with dollars of its
 * own and keeps the one before, whole: its dollars, its coins, its trades and everything that moved. Any of them can be brought back. No dollar ever
 * goes from one to another, so each adds up by itself. Only a practice exchange has this.
 */
export type PracticeRunsRefusal =
  /** A position is open or an order waits. It would stand still while it is away, so the person ends it first. */
  | 'still_open'
  /** Money is on its way to the account or from it, or an hour of funding isn't paid yet. */
  | 'money_on_its_way'
  /** Something borrowed on it isn't paid back. */
  | 'still_owed'
  /** Less than everybody starts with, more than there is to start with, or not in whole dollars. */
  | 'not_an_amount'
  /** That account isn't kept here, or it is not this person's. */
  | 'not_kept';

/** One figure for several accounts together. Null: a price for it is missing. */
export interface AccountsTogether {
  readonly worth: Amount | null;
  /** What trading made on them, fees and funding included. */
  readonly made: Amount | null;
  /** How many positions are open. */
  readonly open: number;
}
/**
 * The accounts beside a main one, where strategies trade. The main one's own figures leave them out, so whoever shows a total says `whole`, or names
 * this part beside it.
 */
export interface WithStrategies extends AccountsTogether {
  /** How many of them hold money. */
  readonly accounts: number;
  /** The main account and every one beside it. */
  readonly whole: AccountsTogether;
}

export interface PracticeRun {
  /** The exchange's own name of the account: what `AsOf.account` and `stands` say. */
  readonly run: string;
  readonly startedAt: Date;
  /** What it was given when it opened. Null: it is a copy of a public account, and began with what that one had. */
  readonly start: Amount | null;
  /** Its dollars, with what its open positions would bring now. Its coins are not in it. Null: a price for that is missing. */
  readonly worth: Amount | null;
  /** What it was given on top since then, while it went on. */
  readonly added: Amount;
  /** What trading made, fees and funding included. What it was given, and money that came in or went out, is not in it. */
  readonly made: Amount | null;
  readonly coins: readonly { readonly coin: string; readonly size: Amount }[];
  /** How many positions are open on it. A kept one has some only when a copy took its place: they stand still until it is back. */
  readonly open: number;
  /** Null: no money of it stands with strategies. */
  readonly strategies: WithStrategies | null;
}

export interface UserVenuePracticeRuns {
  /** The account that stands here now. */
  readonly stands: string;
  /** Which account that is, and since when: what a press names, so that it does its thing once. */
  readonly turn: string;
  readonly now: PracticeRun;
  /** Those that can be brought back, the one kept last first. */
  readonly kept: readonly (PracticeRun & { readonly keptAt: Date })[];
  /** What a fresh one may begin with. */
  readonly least: Amount;
  readonly most: Amount;
  /** More dollars for the one that stands here, while it goes on. `nth`: how many times it got some, which a press names so that it does its thing once. */
  readonly add: { readonly nth: number; readonly least: Amount; readonly most: Amount };
  /** Why the one that stands here can't be left right now. Null: it can. */
  readonly holds: 'still_open' | 'money_on_its_way' | 'still_owed' | null;
  /** Why what was asked for just now wasn't done. */
  readonly refused: PracticeRunsRefusal | null;
}

export interface PracticeRunStart {
  /** The turn that ends with it. When it is over already, nothing happens: so two presses are one fresh start. */
  readonly turn: string;
  /** In whole dollars. */
  readonly start: Amount;
}

export interface PracticeRunBack {
  /** The turn that ends with it. When it is over already, nothing happens. */
  readonly turn: string;
  readonly run: string;
}

export interface PracticeRunAdd {
  readonly turn: string;
  /** `UserVenuePracticeRuns.add.nth` as it was seen. When it is higher by now, nothing happens. */
  readonly nth: number;
  /** In whole dollars. */
  readonly amount: Amount;
}
