/**
 * WHAT TRADES WITHOUT THEM: `plug.alone`. A tested idea that goes on by itself, with money and limits a person set, and everything else that sends orders
 * of theirs while they are away, with the one press that stops it.
 *
 * Two services know a part each: ours for everything on the exchange, and the one for a person's own wallet, whose repeated buys only that wallet can
 * end. "Off" is said only when both were read and nothing is left. What couldn't be read is named, and is never taken for nothing.
 */
import type { Dec, Live, Time } from '../plug.ts';

/** The candle, or what one trade is worth: said by nobody, so the test filled it in. */
export type LeftOpen = 'candle' | 'size';

export interface AloneLimits {
  /** Everything it holds open at once, in dollars. */
  readonly open: Dec;
  /** How many times its money that may be. */
  readonly times: Dec;
  /** What it may lose in a day, and in all. Then it stops. */
  readonly day: Dec;
  readonly total: Dec;
}
/** What a person says before it starts. Every amount is their own: none is filled in for them. */
export interface AloneAsk {
  /** Its own number, made when the form was opened: the same press again finds what the first one did. */
  readonly id: string;
  readonly test: string;
  readonly assistant?: { readonly until: string; readonly ordersPerMinute: number; readonly stopping?: true };
  readonly name: string;
  readonly coin: string;
  readonly candleMs: number;
  /** How far away its stop is, in percent. */
  readonly stop: Dec;
  readonly money: Dec;
  /** What one trade is worth. */
  readonly each: Dec;
  /** What they chose themselves, of what they had left open. */
  readonly named: readonly LeftOpen[];
  /** The lab's verdict about the test that they read and said yes to, by its name. Null: they said yes to none. */
  readonly accepts: string | null;
  /** They read that one trade is far larger here than in the test, and want just these amounts. */
  readonly bigger: boolean;
  /** The ones of this test that stood already when they said that they want another. Any other one that stands turns the start down. */
  readonly beside?: readonly string[];
  readonly limits: AloneLimits;
}

export type AloneStep = 'open_account' | 'app_fee' | 'move_money' | 'let_it_trade';
/** `goesIn`: with `move_money`, the amount in the very message that the wallet signs. It is less than their money where some lies in the account already. */
export type AloneTell = (now: AloneStep, goesIn?: Dec) => void;
export type AloneStarted =
  | { readonly is: 'trades'; readonly id: string }
  /** `begun`: something of it stands already, and the same press goes on from there. */
  | { readonly is: 'no'; readonly words: string; readonly begun: boolean }
  /**
   * There is something they haven't said yes to: what the lab holds against the test, or trades far larger than its own (`big`). Nothing was signed
   * for this press.
   */
  | { readonly is: 'asks'; readonly verdict: string; readonly says: string; readonly big: boolean; readonly begun: boolean }
  /** Nobody knows. The same press asks again and does nothing twice. */
  | { readonly is: 'unanswered'; readonly words: string };

export interface AloneHeld {
  readonly side: 'long' | 'short';
  readonly size: Dec;
  readonly coin: string;
  /** The order at the exchange that closes all of it, and about what that costs from here. Null: nothing protects it. */
  readonly stop: { readonly at: Dec; readonly loss: Dec } | null;
}
export interface AloneRun {
  readonly id: string;
  readonly name: string;
  readonly coin: string;
  readonly candleMs: number;
  /** `waiting`: for their wallet. `over`: it never trades again. */
  readonly state: 'waiting' | 'running' | 'over';
  /** It is over and what it held is still being closed. */
  readonly closing: boolean;
  /** It is over, and an order that had left before that has no answer yet. So it may still open something. One that never traded opens nothing: `left`. */
  readonly leaving: boolean;
  /** Null: it can't be read right now, which doesn't mean that nothing is open. */
  readonly holds: readonly AloneHeld[] | null;
  readonly each: Dec;
  readonly stop: Dec;
  readonly test: string | null;
  readonly limits: AloneLimits;
  /** What it made, with what is open at the price of now, its fees and its funding. Null: not known right now. */
  readonly made: { readonly today: Dec; readonly total: Dec; readonly worth: Dec; readonly at: Time } | null;
  /** What it made in all. Known also while today isn't, and after its account went to a newer one. Null: not known, or it never began. */
  readonly inAll: Dec | null;
  /** What lies in its account, open trades included. Known also while `made` isn't. Null: not known right now, or a newer one has it. */
  readonly worth: Dec | null;
  /**
   * Until when it may trade: the exchange lets every permission end. `over`: it opens and closes nothing, and what is open keeps its stop. `renews`: they
   * can give it the next one, from two weeks before the end. Null: it is over, or waits for its first one.
   */
  readonly permission: { readonly until: Time; readonly over: boolean; readonly renews: boolean } | null;
  /** When it stops by itself, for one that was agreed to with an end of its own. Null: it was started without one. */
  readonly ends: Time | null;
  /** It is over and can't close what it holds any more, because its permission is gone. Only their own wallet can (`bringBack`). */
  readonly needsThem: boolean;
  /** Money can lie in its account, and nobody can say how much right now. False for one whose account went to a newer one. */
  readonly unread: boolean;
  readonly began: Time | null;
  readonly ended: Time | null;
  /** Why it is over, in a sentence. */
  readonly why: string | null;
  /**
   * It was taken back before it traded, and something they had signed for it came all the same or still can. `arrives`: no answer yet. `permission`: the
   * exchange lists the one they gave, which nothing here uses any more. Null: that can't be read. The money there is `worth`. Left out: nothing.
   */
  readonly left?: { readonly arrives: 'money' | 'permission' | null; readonly permission: boolean | null };
  /** It is over because this person reached their own limit for a day. Until the next one begins, at 00:00 UTC, no idea of theirs opens anything. */
  readonly ownLimit: boolean;
  /** It is over, and neither they stopped it nor their own frozen account did. */
  readonly byItself: boolean;
  /** The newest first. `became`: null while nobody knows. */
  readonly signals: readonly {
    readonly at: Time;
    readonly wants: 'long' | 'short' | 'flat';
    readonly became: string | null;
    readonly quote?: {
      readonly source: Time;
      readonly seen: Time;
      readonly signal: Time;
      readonly stale: boolean;
      readonly bid: { price: Dec; size: Dec } | null;
      readonly ask: { price: Dec; size: Dec } | null;
    };
  }[];
  readonly log: readonly { readonly at: Time; readonly words: string }[];
}
export interface AloneTrade {
  readonly n: number;
  readonly side: 'long' | 'short';
  readonly inAt: Time;
  readonly outAt: Time | null;
  readonly net: Dec | null;
  /** What it made of what the trade was worth, in percent, after its costs. Null: it is still open. */
  readonly percent: Dec | null;
  /** The exchange closed it by force: what it covered of the loss, above zero, or kept of the money behind it, below zero. It is in `net`. */
  readonly settled?: Dec;
}
/** What it really did, to lay beside its test. */
export interface AloneResult {
  readonly money: Dec;
  readonly net: Dec;
  readonly netPercent: Dec;
  /** What of `net` its trades, what is open now and the funding don't explain. */
  readonly unexplained?: Dec;
  readonly from: Time | null;
  readonly until: Time;
  readonly trades: readonly AloneTrade[];
  readonly won: number;
  readonly lost: number;
  /** What it wanted and didn't do, each reason once. */
  readonly skipped: readonly { readonly why: string; readonly times: number }[];
}

/** One thing that may still trade without them. */
export interface AloneActs {
  readonly id: string;
  readonly kind: 'strategy' | 'recurring_buy' | 'order_in_parts' | 'agent_plan' | 'assistant' | 'armed_entry' | 'wallet' | 'elsewhere';
  readonly name: string | null;
  /**
   * `on`: it may open something. `leaving`: it is stopped, and an order that had left before has no answer yet, so it may still open something.
   * `closing`: it is over and closes what it holds. `needs`: it is over and its trade is still open, and only their own wallet can close that
   * (`bringBack`). `unsure`: nobody could say. `unread`: it never traded, and what is left of it can't be read. `off`: it is over.
   */
  readonly state: 'on' | 'leaving' | 'closing' | 'needs' | 'unsure' | 'unread' | 'off';
  /** The wallet that alone can end it. Null: we can. */
  readonly wallet: string | null;
}
/** A payment of theirs that repeats. It is no trade, so nothing here ends it: they do, where they pay people. */
export interface AlonePays {
  readonly id: string;
  /** Null: whoever gets it shows no name. */
  readonly to: string | null;
  readonly amount: Dec;
  /** "week". Null: it is signed for a day, and `later` says which. */
  readonly every: string | null;
  /** What it is for, when the next one goes, and how many more of the same come after it. They end it where they bought it. */
  readonly later?: { readonly what: string; readonly from: Time; readonly more: number };
  /** They stopped it already, and its last one could still be taken. */
  readonly stopping: boolean;
}
export interface AloneNow {
  /** Everything was read, by everybody who knows a part, nothing of theirs trades or pays without them, and no trade waits for their wallet. */
  readonly off: boolean;
  /** The same for what trades. With `off` false, a payment goes on or couldn't be read, or a trade is open that only their wallet can close. */
  readonly tradesNothing: boolean;
  readonly hasAssistantAccess?: boolean;
  readonly pays: readonly AlonePays[];
  readonly acts: readonly AloneActs[];
  /** What couldn't be read, as it is called: something of it may still trade. */
  readonly unread: readonly string[];
  /** Wallets with something that only they can end. `here`: it is the one that is open. `elsewhere`: so many of them were made by other apps. */
  readonly wallets: readonly { readonly wallet: string; readonly here: boolean; readonly count: number; readonly elsewhere: number }[];
  /** What goes on and opens nothing by itself, or that they signed for one price: named, never ended. */
  readonly stays: readonly string[];
  /** Of those, the orders that wait for one price, by their `WalletOrder.id`. Left out: nobody named them. */
  readonly priced?: readonly string[];
}
export type AloneAnswer = { readonly ok: true } | { readonly ok: false; readonly words: string };

/** `gone`: taken back just now. `arrives`: no answer yet. `stays`: the exchange takes none back there. `unread`: nobody can say. */
export type PermissionNow = 'gone' | 'arrives' | 'stays' | 'unread';

export interface AlonePart {
  /** Ended ideas that Home has nothing more to say about: they put the notice away, or its money came back. Kept in this browser. */
  readonly settled?: Live<readonly string[]> & { add(name: string): void };
  /** Whether one can be started here, and the largest trade it may make. */
  readonly may: Live<{ readonly start: boolean; readonly mostEach: Dec | null }>;
  readonly now: Live<AloneNow>;
  /** This person's own, the newest first. */
  readonly runs: Live<readonly AloneRun[]>;
  /** What lies in the accounts of these ideas. The total has it as a place of its own (`live/money/ideas.ts`). Null: nothing. `worth` null: it can't be read right now. */
  readonly money: Live<{ readonly worth: Dec | null; readonly trades: boolean } | null>;
  /**
   * What lies in each account that the next idea of the open wallet can take over, because the idea before it is over and holds nothing. Our service
   * takes the one with the most that isn't more than was asked for. Null: that one can't be read. Empty: a new account is opened.
   */
  readonly free: Live<readonly (Dec | null)[]>;
  result(id: string): Live<AloneResult>;
  /** What was begun for this test and isn't done, with everything they said. Null: nothing. */
  begun(test: string): AloneAsk | null;
  /** One signature after the other. `step`: which one the wallet is asked for now. */
  start(ask: AloneAsk, step: AloneTell): Promise<AloneStarted>;
  /** Ends it for good. `closes`: what it holds is closed, and otherwise stays with its stop at the exchange. */
  stop(id: string, closes: boolean): Promise<AloneAnswer>;
  /** Ends at once whatever we can end ourselves. What is left stands in `now`. */
  stopAll(closes: boolean): Promise<AloneAnswer>;
  /** Has the open wallet end what only it can end: one transaction. `elsewhere`: also what other apps ordered there, of which one may be a stop. */
  endWallet(elsewhere: boolean): Promise<AloneAnswer>;
  /** Lets one go on after its permission ends, with one signature. It changes nothing else about it. */
  renew(id: string): Promise<AloneAnswer>;
  /**
   * Brings the money of one that is over back to their own account, and takes back the permission of one that never traded, which is a signature of its
   * own. `permission`: what became of that. Null: nothing is there any more. One that can't close its trade itself
   * (`needsThem`) has the wallet close it first, which is a signature of its own. `closes`: they pressed a button that says so.
   */
  bringBack(
    id: string,
    closes?: boolean,
  ): Promise<{ readonly ok: true; readonly amount: Dec | null; readonly permission?: PermissionNow } | { readonly ok: false; readonly words: string }>;
}
