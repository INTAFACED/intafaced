/**
 * "Can I walk away?" asked by somebody before closing the laptop, and what a screen may say about it.
 *
 * | A person asks | The one answer |
 * |---|---|
 * | Can I go? | `Answer.is`. Only `go` and `empty` mean yes |
 * | What is missing, and what do I do? | `Answer.why` |
 * | What couldn't you see? | `Answer.doubts`. While there is one, nobody reads "You can go" |
 * | What would the last nights have done to me? | `Nights` |
 *
 * A yes is a promise that every open trade has a stop for all of it, and that nothing is closed by force before that stop fires. It is none about
 * money: a stop limits a loss and prevents none.
 */
import type { Dec, MarketId, Time } from './sums.js';

export type Missing =
  /** Of one position. */
  | 'no stop'
  | 'small stop'
  | 'late stop'
  | 'limit stop'
  | 'unsure stop'
  /** Of the account. `together`: each stop is in time alone, and not when they all fire. `opens`: a waiting order can open something. */
  | 'together'
  | 'opens'
  | 'works';
export type Doubt = 'old' | 'unread' | 'margin' | 'keys' | 'other account' | 'no account';

export interface Reason<What extends string = Missing> {
  /** The same as long as the same thing is wrong. */
  id: string;
  what: What;
  market: MarketId | null;
  /** "BTC has no stop." */
  words: string;
  /** What repairs it at the exchange: "On your BTC long, set a stop loss for the whole position at 42,850." */
  todo: string | null;
  /** The level named in the repair, if there is one. */
  price?: Dec | null;
  /** Where one stop would be more than the exchange sells in one order: how much each of them closes. */
  each?: Dec | null;
  /** True when `price` came from a judge-verified wide-stop set (`short === 0`) built from coin worst-day history. */
  wide?: true;
  /** For `together` when pulling stops closer makes the pot hold: stops to pull closer (first first) and total new loss from now. */
  tighten?: {
    readonly stops: readonly { readonly market: MarketId; readonly price: Dec; readonly loss: Dec }[];
    readonly loss: Dec;
    /** Number of covered trades included in `loss`. */
    readonly covered: number;
  };
  /** When no set of stops can make the pot hold: the heaviest trade and exact share/size to close. */
  shrink?: {
    readonly market: MarketId;
    readonly share: Dec;
    readonly close: Dec;
    readonly holds: boolean;
  };
}

export interface NightRow {
  market: MarketId;
  side: 'long' | 'short';
  size: Dec;
  leverage: number;
  value: Dec;
  mark: Dec;
  entry: Dec;
  gain: Dec;
  change24h: Dec | null;
  /** The nearest stop that counts, and how much of the position stops in time cover: "1" is all of it. */
  stop: Dec | null;
  covers: Dec;
  forced: Dec | null;
  /** "0.099": the forced close is 9.9 % away. */
  room: Dec | null;
  /** Null: nothing is missing. A stop in time covers all of it. */
  missing: Missing | null;
  /** "0.78": the nearest stop that counts is 78 % away. */
  toStop: Dec | null;
  /** Funding from now until then at today's rate. Below zero is received. */
  hold: Dec;
}

/** What one bad night could take from every open trade together, from now and before fees and funding. */
export interface BadNight {
  /** "$8,240", or "up to $8,771.02" where it is the end of the money. */
  shown: string;
  cost: Dec;
  /** What it rests on: "if each price moves 10% against you tonight". */
  words: string;
  /** Of each trade alone. Where they share money, all together can't lose more than that, so these may add up to more. */
  each: Readonly<Record<MarketId, Dec>>;
}

export interface Answer {
  is: 'go' | 'empty' | 'not yet' | 'cant tell';
  /** "Not yet." */
  words: string;
  /** "BTC has no stop, and 2 more things are missing." */
  line: string;
  /** The worst first. */
  why: readonly Reason[];
  doubts: readonly Reason<Doubt>[];
  /** What is missing first, then the nearest to its forced close. */
  rows: readonly NightRow[];
  /** So many have a stop in time for all of it. */
  covered: number;
  worth: {
    all: Dec;
    /** The part no stop in time covers. */
    bare: Dec;
    /** From now, if every stop in time fires at its own price. A stop far away is a stop and no small loss. */
    hit: Dec;
  };
  hold: Dec;
  /** Null: it can't be worked out now. Not there: whoever asked didn't want it. */
  badNight?: BadNight | null;
  /** What no figure here can say, in plain words. */
  notes: readonly string[];
  /** The oldest price and reading this stands on. */
  seen: Time;
}

export interface NightEvent {
  market: MarketId;
  what: 'stop' | 'target' | 'forced';
  at: Time;
  /** In which hour of the night, counted from 0. */
  hour: number;
  price: Dec;
  /** The account against now in that moment, for drawing. */
  value: number;
}
/** One of the last nights, with the positions that are open now. For drawing, except `end`. */
export interface OneNight {
  /** When that stretch began. */
  day: Time;
  /** The account against now at the end of each hour, in dollars. */
  path: readonly number[];
  /** Up to where the exchange let it live, in hours. Null: to the end. */
  cut: number | null;
  end: Dec;
  /** The deepest point on the way, about: as if every market had been at the worst price of its hour at once. */
  low: { hour: number; value: Dec };
  events: readonly NightEvent[];
}
export interface Nights {
  /** Newest first. */
  nights: readonly OneNight[];
  /** Tonight's stretch: from now, or by day from eight hours before the person comes back. */
  from: Time;
  hours: number;
  /** A stretch without the small hours is no night. */
  noun: 'night' | 'day';
  stopped: number;
  forced: number;
  /** At the end, not on the way. */
  worst: Dec | null;
  best: Dec | null;
  /** Half of the nights ended better, half worse. */
  middle: Dec | null;
  /** "In 30 nights no stop would have fired." The second is there when the exchange would have closed something. */
  words: readonly string[];
  /** Positions that stand still in it, because the exchange has no past prices for them. */
  without: readonly MarketId[];
  /** Past prices that are still on their way, the largest position first. Until they are here there are no `nights`. */
  reading: readonly MarketId[];
  /** The exchange has answered for so many of these markets. */
  read: { have: number; of: number };
  /** On how many nights a stop, a target or a forced close hit this market. */
  touched: Readonly<Record<MarketId, number>>;
  /** How far each market went against its position on each of `nights`, moved to the price of now. */
  far: Readonly<Record<MarketId, readonly Dec[]>>;
  /** For drawing: its price by the hour over the last day. */
  day: Readonly<Record<MarketId, readonly number[]>>;
}
