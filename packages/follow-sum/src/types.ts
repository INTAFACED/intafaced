import type { Amount } from '@intafaced/ledger-client/money';

/** One public trade of the trader. */
export interface Fill {
  readonly id: string;
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly price: Amount;
  readonly size: Amount;
  /** What they held before it, below zero for a short. */
  readonly before: Amount;
  /** What they paid for it, in dollars. Below zero: they were paid. */
  readonly fee: Amount;
  readonly atMs: number;
}

/** What holding a position cost or brought them. `hours`: how many full hours the line sums up. */
export interface Funding {
  readonly coin: string;
  /** What they held at that hour, below zero for a short. Of a line that sums up a day it says nothing. */
  readonly size: Amount;
  /** Below zero: they paid. */
  readonly amount: Amount;
  readonly atMs: number;
  readonly hours: number;
}

/** What the exchange counted for them at one moment. `made` counts up to now, so only the difference of two of them says something. */
export interface Worth {
  readonly atMs: number;
  readonly worth: Amount;
  readonly made: Amount;
}

/** Money that came to them or left them without a trade. `worth`: in dollars, below zero when it left. */
export interface Move {
  readonly atMs: number;
  readonly worth: Amount;
}

/** Money that came to a part of the account or left it without a futures trade. Null: something happened, and nobody knows how much of it was there. */
export interface PartMove {
  readonly atMs: number;
  readonly futures: Amount | null;
  readonly dollars: Amount | null;
}

/**
 * Which of their money stands behind their futures. The whole account isn't it: coins, a vault and dollars kept apart carry no futures position.
 * `apart`: the futures have dollars of their own, and `futures` is what the exchange counted there. `together`: all dollars of the account stand
 * behind them. Then `futures` tells only what the exchange has set aside for open positions, and all dollars are worked out back from `dollars`.
 * Null: nothing says which of the two it is.
 */
export interface Purse {
  readonly kept: 'apart' | 'together' | null;
  /** All dollars at `openAtMs`, with the open profit. Null: not told. */
  readonly dollars: Amount | null;
  readonly futures: readonly Worth[];
  /** Null: not all of them are told. */
  readonly moves: readonly PartMove[] | null;
}

export interface Bar {
  readonly openMs: number;
  readonly open: Amount;
  readonly high: Amount;
  readonly low: Amount;
  readonly close: Amount;
}

/** Closed bars of one length, the oldest first. */
export interface Bars {
  readonly barMs: number;
  readonly rows: readonly Bar[];
}

/** From a position of this worth on, the exchange asks for more money behind it. */
export interface MarginStep {
  readonly from: Amount;
  /** The most times their money somebody may hold here. */
  readonly mostLeverage: Amount;
  /** What has to be left behind a position: this part of its worth, less `less`. Below it the exchange closes it by force. */
  readonly keep: Amount;
  readonly less: Amount;
}

/** A market somebody can follow in. */
export interface Market {
  readonly coin: string;
  /** Decimals of the smallest size it trades. */
  readonly lotDecimals: number;
  /** What the exchange takes from somebody who trades at the market there, in basis points. */
  readonly exchangeFeeBps: Amount;
  /** How much worse than the price in the middle a small market order is filled, in basis points: half the gap between buyers and sellers. */
  readonly gapBps: Amount;
  /** The smallest first, and at least one. */
  readonly steps: readonly MarginStep[];
  /** `shared`: all of somebody's money stands behind a position here. `own`: only what was set aside for this one, and it can be gone alone. */
  readonly margin: 'shared' | 'own';
}

/** Everything the sum rests on. Whoever makes it says what is missing; the sum itself never guesses. */
export interface Tape {
  /** In the order the exchange made them. */
  readonly fills: readonly Fill[];
  /** From here on no trade is missing. Null: there never were older ones. */
  readonly knownFromMs: number | null;
  /** What they hold now: it tells of a position in which nothing was traded all the time, and whether the last trade is there. */
  readonly open: readonly { readonly coin: string; readonly size: Amount }[];
  /** When `open` was read. `fills` reach up to it. */
  readonly openAtMs: number;
  /** Null: it could not be read whole. */
  readonly funding: readonly Funding[] | null;
  /** By coin and full hour: the part of a position's worth that a long paid to a short, for everybody. It stands in where `funding` can't tell. */
  readonly rates: ReadonlyMap<string, ReadonlyMap<number, Amount>>;
  readonly worth: readonly Worth[];
  /** As far as the exchange still tells of them. What is missing shows in `worth`, and is never guessed. */
  readonly moves: readonly Move[];
  readonly purse: Purse;
  /** By coin. What isn't in here can't be followed, and is named. */
  readonly markets: ReadonlyMap<string, Market>;
  /** Markets the exchange has closed since. Whoever followed then would have traded there, and nobody knows any more how that ended. */
  readonly gone: ReadonlySet<string>;
  /** By coin, any lengths. The longest has to reach over the whole time. */
  readonly bars: ReadonlyMap<string, readonly Bars[]>;
}

/** What the person asks, and what they allow. Parts are written as amounts: a half is 0.5. */
export interface Terms {
  readonly money: Amount;
  /** Both on a full hour. */
  readonly fromMs: number;
  readonly untilMs: number;
  /** How much later than the trader they trade. */
  readonly delayMs: number;
  /** 1: each trade gets the same part of their money as of the trader's. */
  readonly share: Amount;
  /** Below this the exchange takes no order, unless it closes the whole position. */
  readonly smallestOrder: Amount;
  /** All positions together, as so many times their money. */
  readonly mostLeverage: Amount;
  /** One position, as so many times their money. */
  readonly mostPerMarket: Amount;
  /** They stop once this part of their money is lost. 1: never. */
  readonly mostLoss: Amount;
  /**
   * Every order that opens or adds has a stop so far from its price: 0.25 is a quarter. All stops together never take more than `mostLoss` leaves.
   * Left out: there is none.
   */
  readonly stop?: Amount | null;
  /** What the trader holds already at the start: `leave` it until they are out of it, or `join` at that hour's price. */
  readonly atStart: 'leave' | 'join';
  readonly appFeeBps: Amount;
  /** By so much worse than the price each order that answers a trade of theirs comes in. Left out: by nothing. */
  readonly worseBps?: Amount;
}

/**
 * `theirs`: the trader's own price. `likely`: the price after the delay. `bad` and `good`: the worst and the best price of the shortest bar that is
 * known of that moment. The price they really got lies between the two, and in which place nobody knows any more.
 */
export type PriceAs = 'theirs' | 'likely' | 'bad' | 'good';

/** Which of the costs count. The sum is worked out with one more of them each time, and that is how it knows what each of them took. */
export interface Counts {
  readonly price: PriceAs;
  /** False: joins everything at the start whatever the terms say. */
  readonly start: boolean;
  /** Whole lots and the smallest order. */
  readonly small: boolean;
  readonly limits: boolean;
  readonly gap: boolean;
  /** False: what the trader paid for the same trade. */
  readonly exchangeFee: boolean;
  readonly appFee: boolean;
}
export const ALL: Counts = { price: 'likely', start: true, small: true, limits: true, gap: true, exchangeFee: true, appFee: true };

/** How it ended, with the lines that lead from the money at the start to what is left. They add up to the last digit. */
export interface Run {
  readonly left: Amount;
  readonly lines: {
    /** What prices did, at the prices the follower got. */
    readonly trades: Amount;
    readonly exchangeFees: Amount;
    readonly appFees: Amount;
    readonly funding: Amount;
    /** What the exchange kept when it closed everything by force, below zero. Above zero: what they would have owed, and nobody owes it anything. */
    readonly byForce: Amount;
  };
  readonly orders: number;
  /** Dollars traded in all. */
  readonly traded: Amount;
  /** Positions that were opened and closed again, the last ones by the end of the time. */
  readonly closed: number;
  readonly closedWithGain: number;
  /** Trades of the trader after which nothing could be sent because it was for less than the smallest order. */
  readonly tooSmall: number;
  /** Orders that a limit made smaller or stopped. */
  readonly limited: number;
  /** When the loss limit ended it. */
  readonly stoppedAtMs: number | null;
  /**
   * What the hour after that could have taken or brought as well. The limit is looked at once an hour, so whoever held a hair less was still above it
   * and stayed until a later look. `brought` reaches at least up to the limit. Zero: nothing was stopped.
   */
  readonly hourAfterStop: { readonly took: Amount; readonly brought: Amount };
  /** When the exchange closed everything by force, because too little money was left behind it. By every order in which the prices can have come. */
  readonly forcedAtMs: number | null;
  /** When that can have happened first: it depends on the order in which the prices came inside a bar, and nobody knows it. */
  readonly forcedPerhapsAtMs: number | null;
  /** When the exchange first closed a position alone, because the money set aside for it was gone. */
  readonly endedAloneAtMs: number | null;
  /** The deepest fall from the highest point before it, as a part of that point: at each full hour, after each order and after each payment. */
  readonly worstFall: Amount;
  /** By the known prices it can't have been deeper than this between two of those looks: from the best price of every bar down to the worst one, all at once. Never more than all of it. */
  readonly worstFallInside: Amount;
  /** Positions whose size rests on a guess, because nobody knows how much money stood behind the trader's futures just then. */
  readonly guessed: number;
  /** Trades that made the trader's position larger while they were followed, and how many of them led to an order. */
  readonly grew: { readonly theirs: number; readonly copied: number };
  /** Orders whose price came out of bars of this length, by milliseconds. Zero: no bar was there, so the trader's own price stands. */
  readonly pricedBy: ReadonlyMap<number, number>;
  /** Positions, or parts of one, that a stop closed before the trader did. */
  readonly stopped: number;
  /** Of these and of others nobody knows whether the price was at the stop: only the end of a bar was there, and a part of it lies outside of the time. */
  readonly stoppedPerhaps: number;
  /** Orders cut so that all stops together stay inside the loss limit: their size hangs on what everything was worth in that moment. */
  readonly cutByStops: number;
  /** Hours of holding, one for each position. */
  readonly hoursHeld: number;
  /** Those of them whose cost nobody could work out. */
  readonly fundingUnknown: number;
  /** What those hours can have cost or brought at the most: the exchange lets nobody pay more than that. */
  readonly fundingAtMost: Amount;
  /** The days they lie on: with the rate of each hour nothing of them stays unknown. */
  readonly untold: readonly { readonly coin: string; readonly dayMs: number; readonly hours: number }[];
  /** Those of them for which no price is left. */
  readonly hoursUnpriced: number;
  /** Positions that were closed at a price from hours before, because no later one is left. */
  readonly closedUnpriced: number;
  /** Worth at the end of each day, and at the very end. */
  readonly days: readonly { readonly atMs: number; readonly worth: Amount }[];
}

/** One order the follower would have sent. */
export interface Order {
  readonly atMs: number;
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly size: Amount;
  readonly price: Amount;
  /** To the exchange and to the app. */
  readonly fee: Amount;
  /** What they hold after it. */
  readonly after: Amount;
  /** The trader's trade it answers. Null: the start, a limit or the end. */
  readonly fillId: string | null;
}
