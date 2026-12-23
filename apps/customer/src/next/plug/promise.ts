/**
 * THE PROMISE: "A trade may cost me 100, three times a day." Said while calm, and held when not.
 *
 * It holds two things, and both are worked out with everything that can still go wrong already gone wrong:
 *   a trade  may cost `trade`: its stop hit, every fee and all funding paid, whatever was added to it since.
 *   a day    may cost `times` that, counted from the day's best moment, open trades and waiting orders included.
 * What makes neither of them worse is never held: closing, moving a stop closer, setting one, cancelling an order, taking money out.
 *
 * The engine keeps it in `preview`, `review`, `say` and `send`, so no screen has to, and none can get past it.
 */
import type { Dec, Draft, Live, MarketId, Refused, Side, Time, Trade } from '../plug.ts';

/** A trade that is over: what it could cost when it was last confirmed, and what it did. */
export interface Kept {
  market: MarketId;
  side: Side;
  /** The most it could cost, in the words of its last review. Null when it began before the promise. */
  said: Dec | null;
  /** What it earned or cost, fees and funding included: the same figure as in `trades`. */
  result: Dec;
  ended: Trade['ended'];
  at: Time;
}
/** Something that can still cost money: an open trade with everything that waits to join it. */
export interface AtRisk {
  market: MarketId;
  side: Side;
  /** The most it can still cost. "0" when its stop already keeps a profit. */
  cost: Dec;
  /** `waits`: nothing has filled yet. `no stop`: nothing ends it before liquidation does. */
  how: 'stop' | 'no stop' | 'waits';
  /** It can cost more than a trade may: it was there before the promise, or funding pushed it over. */
  over: boolean;
  /** Open since before the promise: no part of the day. It can't be made worse, and adding to it makes it one of today's. */
  before: boolean;
  /** What brings it back inside, one step away from its review. */
  fix: Draft | null;
}
/** A day that is over. */
export interface DayKept {
  from: Time;
  trades: readonly Kept[];
  /** All of them together. */
  earned: Dec;
  /** The most the day may take from its best moment, and what it took. */
  day: Dec;
  lost: Dec;
  /** When it ended early, and how many orders were held after that. */
  ended: Time | null;
  held: number;
}

export interface PromiseNow {
  /** What a trade may cost. Null: nothing was promised, and nothing is held. */
  trade: Dec | null;
  /** How many of those a day may cost, and what that is together. */
  times: number;
  day: Dec | null;
  /** When it was said, and why, in the person's own words. */
  said: { at: Time; because: string | null } | null;
  /** `close`: less is left than a whole trade. `full`: what is open can use up the rest of the day. `over`: until `opens`. */
  state: 'none' | 'open' | 'close' | 'full' | 'over';
  /** The most a new trade may cost now: `trade`, or what is left of the day when that is less. */
  most: Dec;
  /** `day` = `lost` + `risk` + `left`, unless a price jumped past a stop. */
  lost: Dec;
  risk: Dec;
  left: Dec;
  /** What today's closed trades made together, and the best that ever was. A win doesn't buy a bigger loss. */
  earned: Dec;
  best: Dec;
  closed: readonly Kept[]; // newest first
  open: readonly AtRisk[]; // the dearest first
  /** A day runs from 6 in the morning to 6 in the morning, in the place where the promise was made. */
  from: Time;
  ends: Time;
  zone: string;
  /** `over`: the next morning, and never sooner than eight hours after the day ended. */
  opens: Time | null;
  /** Asked for in the heat: more, or no promise at all (null). `ready` in the morning, before the first trade. Until then nothing changes. */
  asked: { trade: Dec | null; times: number; at: Time; from: Time; ready: boolean } | null;
  /** The last day with a trade in it, from the last week. */
  before: DayKept | null;
}

/** What a draft would take of the promise. */
export interface Weighed {
  /** The most the whole trade can cost after this. Null when the draft isn't complete, or has nothing to do with it. */
  cost: Dec | null;
  /** What is left of the day now, and after this. */
  left: Dec | null;
  after: Dec | null;
  /** Why it is held, and in which field. Null: go ahead. */
  holds: { why: 'trade' | 'day' | 'over' | 'no stop' | 'unsure'; field: 'size' | 'stop' | 'account'; words: string } | null;
  /** The same thing as far as the promise lets it go: a smaller size, or the furthest stop. */
  fits: Draft | null;
}

/**
 * The last thirty days once more: the same trades at the same size, each out in the moment it had cost what was said, and none opened
 * after a day was full. It looks at real prices, so a trade that was down that far and came back counts against the promise.
 */
export interface MonthAgain {
  from: Time;
  trades: number;
  /** What the closed trades made, and what they would have made. */
  was: Dec;
  would: Dec;
  /** Trades that would have ended at the number, and trades that would never have been opened. */
  cut: number;
  never: number;
  /** The prices inside some of these trades aren't here yet: more of them may have ended at the number. */
  about: boolean;
  /** The worst day of the month, both ways: what a limit buys, whatever it did to the sum. "0" when none was lost. */
  worst: { was: Dec; would: Dec };
  /** Both sums after each trade, for drawing. */
  line: readonly { t: Time; was: number; would: number }[];
}

export interface PromiseHalf {
  now: Live<PromiseNow>;
  /** Cheap: ask while somebody pulls. `unknown` when no trade ended in thirty days. */
  month: Live<(trade: Dec, times: number) => MonthAgain>;
  /** Cheap: ask on every key press. */
  weigh(draft: Draft): Weighed;
  /**
   * Says it, or says it anew; null is "no promise". Less counts from this moment. More is only written down, and asked again in the
   * morning. The very first one can be corrected until the first trade. What is left out stays as it was.
   */
  set(trade: Dec | null, more?: { times?: number; because?: string | null }): Promise<{ from: 'now' | 'morning'; at: Time } | Refused>;
  /** The answer to `asked`. "No" at any time; "yes" only when it is `ready`. */
  answer(yes: boolean): Promise<void>;
}
