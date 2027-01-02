/**
 * An order that waits for the market: "if btc closes the hour below 44k, close half". It waits with us and not at the exchange: our service
 * watches, also while no page is open, and then it asks. It gives control; a stop protects. What it waited for is read from the market's own candles, also
 * for the time nobody looked, and is always said with its moment.
 */
import type { Watch } from '@intafaced/contracts/alert-watch';
import type { Dec, Draft, Live, MarketId, Preview, Refused, Setting, Time } from '../plug.ts';

export type CandleStep = '5m' | '15m' | '1h' | '4h' | '1d';
/**
 * `touch`: the price gets there. `close`: a candle of that length ends beyond the price; while it is still open nothing happens. `watch`: something else
 * than one price, as an alert follows it: an indicator, funding, open interest. Nobody knows at which price that will be.
 */
export type When =
  | PriceWhen
  | {
      is: 'watch';
      watch: Watch;
      /** "RSI 14 goes below 30 on the 1h close" */ says: string;
      /** "RSI 14 went below 30" */ past: string;
      /** "RSI 14 below 30", as the alerts call it. */ name: string;
    };
export type PriceWhen = { is: 'touch'; way: 'up' | 'down'; price: Dec } | { is: 'close'; step: CandleStep; way: 'up' | 'down'; price: Dec };
/** Percent of the price the order goes in at: "2" is 2 %. */
export interface Away {
  stop?: Dec;
  target?: Dec;
}

export interface WaitAsk {
  /** As it was typed. */
  line: string;
  market: MarketId;
  when: When;
  /** What to do then, already fixed: a stop "2 %" away is a price here. Null: only tell me. */
  draft: Draft | null;
  /** Of a `watch`: a stop or target that was typed as a distance. In `draft` it stands as it would be at the price now, and it is worked out again at that moment. */
  away?: Away;
  /** Of a message without an order: every time, not only once. */
  again?: true;
}
export interface Wait extends WaitAsk {
  id: string;
  /** "BTC closes the hour below 44,000" and "close half of BTC". */
  words: string;
  act: string;
  /** `ask`: it gets ready and Enter sends it. `send`: it goes out by itself, and can only make a position smaller. */
  mode: 'ask' | 'send';
  at: Time;
  /** It ends then, whatever happened. */
  until: Time;
  /** `ready`: it happened, and `draft` lies there to be reviewed. `over`: `why` says how it ended. */
  state: 'waiting' | 'ready' | 'over';
  /** The price that did it and when, as the market's candles say. `late`: nobody was looking then. */
  happened: { at: Time; price: Dec; words: string; late: boolean } | null;
  why: string | null;
  /** When the candle it waits for ends next. */
  closes: Time | null;
  /** What `draft` would do at that price, as the account stands now. */
  does: Preview | null;
}
/** A line while it is typed. */
export interface WaitLook {
  /** Null while something is missing: `problem` says what. */
  ask: WaitAsk | null;
  words: string;
  act: string;
  market: MarketId | null;
  when: When | null;
  /** `draft` at the price it waits for. */
  does: Preview | null;
  /** One sentence with the dollars: "Closes 0.125 BTC at 44,000 and brings −34.20 USDC." */
  effect: string;
  /** Current terms for an opening futures order. Null when unread. The order takes the ticket’s terms when sent. */
  currentTerms?: Setting | null;
  /** It can only make a position smaller, so it may go out by itself. */
  leaves: boolean;
  /** What to know before saying yes, for example that a stop comes first. */
  warns: string | null;
  problem: string | null;
  /** Whole lines to go on with. */
  next: readonly string[];
  /** Null: it has no end, as a message without an order. */
  until: Time | null;
  closes: Time | null;
}
export interface Waits extends Live<readonly Wait[]> {
  /** Null: this line is no waiting order. */
  look(text: string, here: MarketId | null): WaitLook | null;
  /** The same, with the condition chosen by mouse: `act` is only what to do then, "buy $500 stop 2%". Null: this market isn’t here. */
  lookAt(watch: Watch, act: string, market: MarketId): WaitLook | null;
  make(ask: WaitAsk, mode?: 'ask' | 'send'): Promise<{ id: string } | Refused>;
  change(id: string, to: { price?: Dec; mode?: 'ask' | 'send' }): Promise<{ id: string } | Refused>;
  /**
   * Takes it away, or lets a ready one pass. `words`, said once: it is off the list and nothing was sent. One that went out, or may have,
   * is refused.
   */
  drop(id: string): Promise<{ id: string; words?: string } | Refused>;
}

/** What stands at the exchange when the last page closes, and what doesn't. */
export interface Leaving {
  words: string;
  stays: { stops: number; targets: number; orders: number };
  /** Waiting orders: they need a page. */
  ends: number;
  /** Positions without a stop. */
  bare: readonly MarketId[];
  /** The one press that helps most. */
  fix: Draft | null;
  /** Whether the account can be left alone until this time tomorrow. Missing while it is still being read. */
  walk?: Walk;
}
/** "Can I walk away?" Anything but `go` is a no, and what can't be known is never a `go`. */
export interface Walk {
  is: 'go' | 'not yet' | 'cant tell';
  /** "Not yet" */
  words: string;
  /** The worst thing that is missing, or why it holds. */
  line: string;
  /** The one press that repairs it. After that the answer names the next. */
  fix: Draft | null;
  /** Exact total loss from now if every stop hits once a `together` / late-stop pull is applied. */
  fixLoss?: Dec;
  /** Number of trades summed into `fixLoss` (so single-trade vs multi-trade totals are labelled honestly). */
  fixLossCount?: number;
  /** Stops to pull closer when all trades already have stops (`together`); the first one is in `fix`. */
  tighten?: readonly { readonly market: MarketId; readonly stop: Dec; readonly loss: Dec }[];
  /** Judge-verified wide stop prices for each bare market that holds jointly on its money (`short === 0`). */
  stops?: Readonly<Record<MarketId, Dec>>;
  /** The stop the check names for each trade without one, also where it wouldn't hold in a crash: the public page and Raycast say the same price. */
  named?: Readonly<Record<MarketId, Dec>>;
  /** The first trade without a stop is more than one order closes: it needs so many, of so much each. No press sets them, so there is no `fix`. */
  split?: { readonly market: MarketId; readonly parts: number; readonly each: Dec };
  /** Open trades without a stop. While there is one, `is` is never `go`, and `line` names them with what a bad day would cost. */
  bare?: readonly MarketId[];
  /** What is missing beside those trades, for whoever has already spoken of them or keeps quiet about them. */
  other?: Walk;
  /** `go`: a stop in time closes all of every open trade. */
  covered?: boolean;
  /**
   * What one press can do about what is missing (`do: 'leave'`): the orders that can still open something, and the stop for each trade that lacks one. `after`: the same
   * check on the account as it would be after it, so a screen never promises a yes that wouldn't come. Left out: there is nothing of it to do.
   */
  ready?: {
    readonly orders: readonly string[];
    readonly stops: readonly { readonly market: MarketId; readonly stop: Dec }[];
    readonly after: Pick<Walk, 'is' | 'line'>;
  };
  /**
   * A rate decision, inflation or jobs within the day, for a market they hold or have an order in. It stands beside the verdict and never changes it: a stop
   * holds or it doesn't, whatever is published.
   */
  ahead?: string;
  /** Only because of a read that is asked again within seconds, so whoever keeps this answer asks again soon too. */
  soon?: true;
}
