/**
 * THE READING: what somebody's own account tells them that they didn't know. The plug's part for it: `plug.reading`.
 *
 * `first` is the one to open with. It rests on what stands open now, so it is there as soon as the open trades and their orders are, and it never
 * waits for the past. With nothing open it is the trade that ended last, from the fills of the last days.
 *
 * Every finding is true for this person or isn't here. Where too little is known nothing is said: no advice, no judgement, and never that a stop
 * would have saved an amount. Every figure is one that Activity and Money add up to as well, and what a price would do is the same sum as `whatIf`.
 */
import type { Dec, MarketId, Side, Time } from '../plug.ts';

/** One of each at most, except where `if it moves` is said of a coin they own as well and of one they only trade. What each one says stands in `live/reading/words.ts`. */
export type FindingId =
  // what stands open now: what can cost them most
  | 'near liquidation'
  | 'late stop'
  | 'no stop'
  | 'part stop'
  | 'limit stop'
  // what stands open now: something to try
  | 'if it moves'
  | 'if everything moves'
  | 'break even'
  // what was
  | 'last trade'
  | 'best trade'
  | 'fees this week'
  // how somebody trades: only when they ask ("read my trading"), never to open with
  | 'costs'
  | 'quick trades'
  | 'market price'
  | 'coin that carries'
  | 'coin that costs'
  | 'side'
  | 'long held'
  | 'held'
  | 'right after a loss'
  | 'larger after a loss'
  | 'after a bad start'
  | 'busy days'
  | 'added while behind'
  | 'largest trades'
  | 'wins and losses'
  | 'few losses'
  | 'few wins'
  | 'given back'
  | 'liquidations';

export interface Figure {
  /** What it is, in a word or two: "3.8557 BTC held", "Fees". */
  readonly name: string;
  /** Exact, and below zero where it is lost or paid. A `share` "0.12" is 12 %. */
  readonly amount: Dec;
  readonly in: 'USDC' | 'price' | 'share' | 'minutes' | 'trades' | 'fills' | 'days';
  readonly market?: MarketId;
}

/** What a press on it opens. Nothing is set or sent by it. */
export type Opens =
  /** "Can I walk away?": `plug.leaving`, and the exit that is missing. */
  | { readonly to: 'walk'; readonly market: MarketId }
  /** The editor of a stop. */
  | { readonly to: 'stop'; readonly market: MarketId }
  /** The scenario that can be changed. `asset: null` is everything at once. `move` "-0.1" is 10 % down. `base/if-moved.ts` is its one sum. */
  | { readonly to: 'what if'; readonly asset: string | null; readonly market: MarketId | null; readonly move: Dec }
  /** The entry beside the price that covers all costs. */
  | { readonly to: 'break even'; readonly market: MarketId; readonly entry: Dec; readonly covers: Dec }
  /** One trade with its day, its fills and its fees. */
  | { readonly to: 'trade'; readonly id: string }
  /** Activity, with these trades or this time. */
  | { readonly to: 'activity'; readonly trades: readonly string[]; readonly from: Time; readonly until: Time }
  /** One of the person's own rules (`rest.rules`), with what their trades say it could be. */
  | { readonly to: 'rule'; readonly rule: 'pause'; readonly minutes: number }
  | { readonly to: 'rule'; readonly rule: 'day loss'; readonly most: Dec }
  | { readonly to: 'rule'; readonly rule: 'trades a day'; readonly day: number };

export interface Finding {
  readonly id: FindingId;
  /** One sentence. */
  readonly words: string;
  /**
   * For a screen where the move can be changed right in the sentence: what stands there without the move ("Your BTC long has no stop."), so that it isn't
   * said twice. Empty: the move is all it says. Absent: `words` hold no move.
   */
  readonly stands?: string;
  /** What the figures are made of, or how it was counted, in one short sentence. */
  readonly how: string;
  /** The first ones are those that `words` rest on. */
  readonly figures: readonly Figure[];
  /** It can cost them money while they read it. These come first. */
  readonly urgent: boolean;
  /** The market it is about. Null: about several, or about how they trade. */
  readonly market: MarketId | null;
  readonly side: Side | null;
  /** The same thing as somebody would ask it: the search line answers exactly these words. Null: no question there leads to it. */
  readonly ask: string | null;
  /** What a press opens, and the words of that press: "Show trade". */
  readonly opens: Opens;
  readonly press: string;
  /** The ids in `plug.money.trades`, the newest first. Empty where it rests on what stands open. */
  readonly trades: readonly string[];
  /**
   * `counted`: added up from what the exchange booked or says now. `pattern`: the same, and it held in the older and the newer half of these trades
   * and without the largest of them. `worked out`: what would happen at another price.
   */
  readonly sure: 'counted' | 'pattern' | 'worked out';
  /** When it happened, for one that belongs to a day. */
  readonly at: Time | null;
  /** The time it covers, in words: "since 17 September", "this month". Null: it is about now. */
  readonly period: string | null;
}

export interface Reading {
  /** The one to open with: what can cost them most first. Null: nothing is true enough, or it isn't known yet. */
  readonly first: Finding | null;
  /** Everything that is true for them, the most important first. `first` is one of these. */
  readonly all: readonly Finding[];
  /** The answer to "read my trading": up to five of them, each about something else. */
  readonly best: readonly Finding[];
  /**
   * The past that was read. `reading`: more of it comes, so nothing is said about it but how far it reaches. `few`: too few closed trades to say how
   * somebody trades, and `words` say so.
   */
  readonly past: {
    readonly state: 'reading' | 'few' | 'read' | 'unread';
    readonly fills: number;
    readonly trades: number;
    readonly since: Time | null;
    /** "2,077 fills since 26 September" */
    readonly words: string;
  };
}
