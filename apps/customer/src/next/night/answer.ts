/**
 * "Can I walk away?" asked by somebody before closing the laptop, and what a screen may say about it.
 *
 * | A person asks | The one answer |
 * |---|---|
 * | Can I go? | `Answer.is`. Only `go`, `ring` and `empty` mean yes |
 * | What is missing, and what do I do? | `Answer.why` |
 * | What couldn't you see? | `Answer.doubts`. While there is one, nobody reads "You can go" |
 * | What would the last nights have done to me? | `Nights` |
 * | What happened while I was away? | `Watch` |
 *
 * A yes is a promise that nothing is closed by force before a stop fires, never about money: a long that can fall to zero without a forced
 * close needs no stop for it, and the line beside the yes says what it can lose. A ring is a promise to ring, never about safety.
 */
import type { Dec, MarketId, Time } from './sums';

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
  | 'works'
  | 'late ring'
  /** `history`: past prices that an agreed ring has to be tried on are still being read. */
  | 'history'
  | 'quiet';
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
  /** Null: nothing is missing. Without a stop that covers all of it, it is one that can't be closed by force. */
  missing: Missing | null;
  /** "0.78": the nearest stop that counts is 78 % away. */
  toStop: Dec | null;
  /** Where it rings: agreed, or what one press would set, and what the position loses from now until there. */
  ring: { price: Dec; set: boolean; cost: Dec } | null;
  /** Funding from now until then at today's rate. Below zero is received. */
  hold: Dec;
}

export interface Answer {
  is: 'go' | 'empty' | 'ring' | 'not yet' | 'cant tell';
  /** "Not yet." */
  words: string;
  /** "BTC has no stop, and 2 more things are missing." */
  line: string;
  /** The worst first. Those a ring stands in for are gone from here. */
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
  /** What one press on "Ring me instead" sets, in words. Null: nothing it could stand in for. */
  offer: string | null;
  /** Past prices are still on their way, and until then no ring is offered. */
  wait: string | null;
  /** What it rings for once agreed. */
  rings: string | null;
  hold: Dec;
  /** What no figure here can say, in plain words. */
  notes: readonly string[];
  /** The oldest price and reading this stands on. */
  seen: Time;
}

export interface NightEvent {
  market: MarketId;
  what: 'ring' | 'stop' | 'target' | 'forced';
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
  rang: number;
  stopped: number;
  forced: number;
  /** On so many of them the ring might have come less than an hour before the forced close, or not at all: then nobody leaves on a ring. */
  late: Readonly<Record<MarketId, number>>;
  /** So many nights the rings were tried on. A coin that is newer than some of them stood still there, and those aren't among `nights`. */
  tried: number;
  /** At the end, not on the way. */
  worst: Dec | null;
  best: Dec | null;
  /** Half of the nights ended better, half worse. */
  middle: Dec | null;
  /** "In 30 nights I’d have woken you twice." The second is there when the exchange would have closed something. */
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

export interface Ring {
  /** Levels at the time of the agreement. Other alarms have no ruler. */
  way: { from: Dec; price: Dec; to: Dec | null; half: boolean } | null;
  id: string;
  at: Time;
  /** "BTC reached 44,000, halfway to its forced close." */
  words: string;
  market: MarketId | null;
}
export interface Watch {
  /** Somebody pressed "Ring me instead", or asked to be watched. */
  on: boolean;
  since: Time | null;
  ended: Time | null;
  rang: number;
  ringTimes: readonly Time[];
  gaps: readonly { from: Time; to: Time }[];
  /** Nobody said "Got it" yet: these ring. Newest first. */
  open: readonly Ring[];
  /** It makes a sound now. After ten minutes without an answer it falls silent and the words stay. */
  ringing: boolean;
  /** Since when it sees nothing. */
  blind: Time | null;
  /** In minutes, and only what it really saw. */
  watched: number;
  missed: number;
  /** After the night, in one line: "All quiet. I watched 8 h 2 min." Null while there is nothing to tell. */
  report: string | null;
  /** Everything behind that line, in order of time. */
  log: readonly { at: Time; words: string }[];
}
