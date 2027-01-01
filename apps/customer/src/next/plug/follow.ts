/**
 * Follow a trader: somebody pastes a public address, and reads what following it would really have left them, beside what the trader made. It reads
 * the past and sends no order. Every amount is the service's own exact text; `between` always stands where `left` does.
 */
import type { Dec, Live, Time } from '../plug.ts';
import type { FollowCopies } from './follow-copy.ts';

/** How they would have followed. What they never chose is as the service has it. */
export interface FollowTerms {
  readonly money: Dec;
  readonly days: number;
  readonly delaySeconds: number;
  /** What the trader already holds when they begin: left alone, or joined. */
  readonly atStart: 'leave' | 'join';
  /** At most their money once in each market and three times in all, or trades as large beside their money as the trader's. */
  readonly size: 'careful' | 'theirs';
  /** How far from its price every order has a stop: "0.1" is a tenth. Null: there is none. */
  readonly stop: Dec | null;
}
/** What stands between the trader's result and theirs, in the order in which it is taken off. */
export type FollowStep = 'not_followed' | 'start' | 'small' | 'limits' | 'later' | 'gap' | 'exchange_fee' | 'app_fee';
export type FollowCannot =
  | 'never_used'
  | 'trading_key'
  | 'vault'
  | 'no_trades'
  | 'no_worth'
  | 'too_little_known'
  | 'missing_trades'
  | 'market_gone'
  | 'no_prices'
  | 'no_funding'
  | 'too_few_followed'
  | 'not_here'
  | 'too_many_markets'
  | 'source_wrong';
/** Why nobody is told for sure that it would have been a gain. */
export type FollowUnsure =
  | 'forced'
  | 'stop'
  | 'funding'
  | 'market_gone'
  | 'markets_left_out'
  | 'own_margin'
  | 'missing_trades'
  | 'no_price'
  | 'prices_end'
  | 'their_money'
  | 'sub_accounts'
  | 'few_trades';
export interface FollowRange {
  readonly least: Dec;
  readonly most: Dec;
}
export interface FollowTrader {
  /** What they made as a part of what they had: "0.314". Null: the exchange's record doesn't say. */
  readonly made: Dec | null;
  readonly onYourMoney: Dec | null;
}
export interface FollowAnswer {
  readonly from: Time;
  readonly until: Time;
  /**
   * `more`: a gain at the worst price too, and everything it rests on is known. Only then anything in the room may look like a gain. `less`: a loss at
   * the best price too. `unclear`: neither of them. `cannot`: nobody can say.
   */
  readonly verdict: 'more' | 'less' | 'unclear' | 'cannot';
  readonly cannot: FollowCannot | null;
  /** Accounts of the same person from which they do trade, where this address is quiet. */
  readonly elsewhere: readonly { readonly address: string; readonly lastTradeAt: Time }[];
  /** Never beside `more`. */
  readonly unsure: readonly FollowUnsure[];
  /** The whole answer in the service's own sentences. */
  readonly says: readonly string[];
  readonly money: Dec;
  /** What would be left. Null: nobody can say. */
  readonly between: FollowRange | null;
  /**
   * The same at the trader's own prices, which nobody gets: never shown without `bears`, the part by which each price may be worse until the gain is gone.
   * `more`: it bears that and more. Null there: at the lower end it is no gain. Null: an older answer.
   */
  readonly atTheirs: (FollowRange & { readonly bears: { readonly worse: Dec; readonly more: boolean } | null }) | null;
  /** Measured on their newest trades: by what part the price was worse so many seconds later, on average. Below zero: better. Null: too few to say. */
  readonly later: { readonly orders: number; readonly from: Time; readonly seconds: number; readonly worse: Dec } | null;
  readonly trader: FollowTrader;
  readonly inBitcoin: Dec | null;
  /** From `began` down to what is left. */
  readonly steps: readonly { readonly step: FollowStep; readonly amount: Dec }[];
  readonly left: Dec | null;
  readonly began: Dec | null;
  readonly paid: { readonly exchange: Dec; readonly app: Dec; readonly funding: Dec } | null;
  readonly orders: {
    readonly sent: number;
    readonly dollars: Dec;
    readonly closed: number;
    readonly closedWithGain: number;
    readonly tooSmall: number;
    readonly limited: number;
    /** Closed by a stop before the trader did. Absent: there were none to be met. */
    readonly stopped?: number | undefined;
  } | null;
  /** A part: "0.117". `atMost`: how deep it can have been for a moment. */
  readonly fall: { readonly deepest: Dec; readonly atMost: Dec } | null;
  /** The hour in which a price moved farthest while they traded it. `part`: "0.13". Null: nobody knows. */
  readonly sharpest: { readonly coin: string; readonly at: Time; readonly part: Dec } | null;
  /** When their own loss limit ended it. */
  readonly stoppedAt: Time | null;
  /** When the exchange closed everything by force. */
  readonly forcedAt: Time | null;
  /** Trades whose size rests on a guess about how much money the trader had. */
  readonly guessed: number;
  /** The part of their money they were ready to lose: "0.5". */
  readonly mostLoss: Dec;
  /** `gain`: a sure one, as in `verdict`. */
  readonly delays: readonly { readonly seconds: number; readonly between: FollowRange; readonly gain: boolean }[];
  readonly starts: readonly { readonly from: Time; readonly left: Dec; readonly least: Dec; readonly gain: boolean }[];
  /** So few finished trades that it may just as well be luck. */
  readonly few: boolean;
  /** With this much nine of ten of the trades could have been copied. */
  readonly enough: Dec | null;
  readonly worth: readonly { readonly at: Time; readonly dollars: Dec; readonly bitcoin: Dec | null }[];
  readonly assumed: readonly string[];
  readonly unknown: readonly string[];
}
/** What is certain once their trades are read, minutes before the rest. */
export interface FollowSoFar {
  readonly from: Time;
  readonly trades: number;
  readonly markets: number;
  readonly lastTradeAt: Time | null;
  readonly trader: FollowTrader;
  /** Since when that counts: before `from` where too few of their trades are known. */
  readonly madeSince: Time;
}
export type FollowState =
  | {
      readonly is: 'reading';
      /** What is happening: they wait for others, their trades are read, the prices of that time are, or it is worked out. */
      readonly at: 'waits' | 'trades' | 'prices' | 'result';
      readonly percent: number;
      /** How many go first. */
      readonly before: number;
      /** Of the newest few that had to be read: how many, and the seconds the quickest and the longest took once it was their turn. Null: nobody knows. */
      readonly lately: { readonly looks: number; readonly least: number; readonly most: number } | null;
      readonly soFar: FollowSoFar | null;
    }
  /** `anyway`: what is known of a trader about whom nobody can say more. */
  | { readonly is: 'ready'; readonly answer: FollowAnswer; readonly anyway: FollowSoFar | null }
  | { readonly is: 'failed'; readonly why: string };
export interface FollowLook {
  readonly id: string;
  readonly address: string;
  readonly terms: FollowTerms;
  readonly askedAt: Time;
  readonly readAt: Time | null;
  /** Why nobody can follow them, whatever the terms, in the service's words. Null: somebody can, or nobody knows yet. */
  readonly never: string | null;
  /** One that was drawn by lot and stands here for everybody: no look of their own, so nothing starts from it. */
  readonly isDrawn?: boolean;
  readonly state: FollowState;
}
/** One line of their list. Its result is two ends, and never one likely figure. */
export interface FollowRow {
  readonly id: string;
  readonly address: string;
  readonly terms: FollowTerms;
  readonly askedAt: Time;
  readonly state: 'reading' | 'ready' | 'failed';
  readonly percent: number;
  readonly short: {
    readonly verdict: FollowAnswer['verdict'];
    readonly between: FollowRange | null;
    readonly cannot: FollowCannot | null;
    readonly few: boolean;
  } | null;
  /** Its answer was worked out by an older rule, so none is told here. Opened, it is read again. */
  readonly isOld?: boolean;
}
/** Real traders drawn by lot among those who can be followed, in the order of the lot. Nobody is chosen or put first for how it went. */
export interface FollowDrawn {
  /** So many of everybody were drawn, until `of` of them could be followed. `rows` has those whose answer is there already. */
  readonly from: number;
  readonly of: number;
  readonly rows: readonly FollowDrawnRow[];
  /** All `of` of them by address, in the order of the lot. They stand there also while nobody has read one, or knows whether somebody has. */
  readonly lot: readonly string[];
}
export interface FollowDrawnRow extends Pick<FollowAnswer, 'verdict' | 'cannot' | 'money' | 'between' | 'atTheirs' | 'later' | 'few'> {
  readonly id: string;
  readonly address: string;
  readonly readAt: Time;
  /** What they made themselves, as a part of what they had. Null: the exchange doesn't say. */
  readonly made: Dec | null;
}
/** A refusal in words for a person. `door`: signing in comes first. */
export interface FollowNo {
  readonly ok: false;
  readonly words: string;
  readonly door?: true;
}
export type FollowDone<T> = { readonly ok: true; readonly value: T } | FollowNo;

/** Three made-up traders: one worth following, one that wasn't, and one nobody can say anything about. */
export type FollowExample = 'holder' | 'scalper' | 'machine';

export interface FollowPart {
  /** Whose looks these are, and "" for a visitor. Another one, and nothing of the last person stays in the room. */
  readonly whose: Live<string>;
  /** What they looked at, the newest first. */
  readonly looks: Live<readonly FollowRow[]>;
  readonly look: (id: string) => Live<FollowLook>;
  /** Absent: none are read here. */
  readonly drawn?: Live<FollowDrawn>;
  /** What somebody gets, on a trader that doesn't exist. */
  readonly example: (one: FollowExample) => Live<FollowLook>;
  /** Asks, and answers at once with the look, which is then read. The same question again is the same look. `again`: reads the trader anew. */
  readonly ask: (address: string, terms: FollowTerms, again?: boolean) => Promise<FollowDone<string>>;
  /** Deletes every look at this trader and all that was read about them. */
  readonly forget: (id: string) => Promise<FollowDone<number>>;
  /** Following one with practice money. Absent: that can't be done here, and nothing in the room speaks of it. */
  readonly copies?: FollowCopies;
}
