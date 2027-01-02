/**
 * ONE LINE: one short sentence with one button at the nine moments that matter, and silence otherwise.
 *
 * Shared pure types live here in `plug/` so `base/` (⌘K / ASK), `ui/` (Desk, Home, Phone), and `live/` (the nine
 * speakers and arbitrator) all speak the same contract without breaking the one-way layer wall (`wall.test.ts`).
 *
 * Re-exported alongside the arbitrator (`pick`) from `live/lines/index.ts`.
 */
import type {
  Account,
  Bill,
  Danger,
  Dec,
  Draft,
  Fill,
  Hold,
  Known,
  Live,
  Market,
  MarketId,
  Order,
  Position,
  Preview,
  Quote,
  Side,
  Time,
  Trade,
} from '../plug.ts';
import type { Gap, MoneyDraft, MoneyPreview, Place } from './money.ts';
import type { Reading } from './reading.ts';
import type { Rules } from './rest.ts';
import type { Leaving, Walk } from './waits.ts';

/** One coin's worst adverse 24-hour move over the past year, as positive decimal shares (e.g. "0.14" = 14%). */
export interface WorstDayMove {
  /** Largest 24-hour fall (adverse for longs). Null when daily history could not be read. */
  readonly down: Dec | null;
  /** Largest 24-hour rise (adverse for shorts). Null when daily history could not be read. */
  readonly up: Dec | null;
}

/** The nine moments at which the app may speak one short sentence. */
export type Moment = 'start' | 'before' | 'open' | 'day' | 'loss' | 'win' | 'leave' | 'sold' | 'held';

/**
 * Strict priority order when two moments want to speak at once:
 *   1. `forced`      — a forced close is near (NEVER silenced, even after three ignores)
 *   2. `unprotected` — a trade without protection
 *   3. `day-limit`   — the day's limit (reached or offered once)
 *   4. `safe-money`  — money that must stay safe (start, before a trade, or after a loss)
 *   5. `win`         — moving profit to safe money
 *   6. `told`        — what a stop sold or bought back, or what a limit of their own held back, and how the price has gone on since: nothing has to
 *                      be done, so everything else speaks first
 */
export type Urgency = 'forced' | 'unprotected' | 'day-limit' | 'safe-money' | 'win' | 'told';

/** Moving money between a person's own places (always reviewed and signed by the person, never the trading key). */
export type MoneyMove = MoneyDraft;

/**
 * Opening a room, sheet, or calm dismissal without placing an order or moving money.
 * Discriminated cleanly on `open` (never overlaps with `Draft` or `MoneyMove`, which discriminate on `do`).
 */
export type Open =
  /** Open the unified safe-money / upcoming-bills section in Money. */
  | { readonly open: 'safe-money'; readonly amount?: Dec }
  /** Open a market on the desk, optionally focusing a ticket field. */
  | { readonly open: 'desk'; readonly market: MarketId; readonly focus?: 'size' | 'risk' | 'stop' }
  /** Open the stop editor for an open position. */
  | { readonly open: 'stop'; readonly market: MarketId; readonly at?: Dec }
  /** Open Borrow, where a loan is paid back. */
  | { readonly open: 'borrow' }
  /** Open the walk-away / leaving check. */
  | { readonly open: 'walk'; readonly market?: MarketId }
  /** Open the person's own daily loss limit rule, pre-filled with a sensible figure. `from`: today has lost more than that already, so it counts from the next day. */
  | { readonly open: 'day-limit'; readonly most?: Dec; readonly from?: 'tomorrow' }
  /** Open the Money room (for example to keep safe money where it is or inspect balances). */
  | { readonly open: 'money'; readonly part?: 'move' | 'withdraw' | 'add' | 'safe' }
  /** Calmly acknowledge or decline without changing orders or money. */
  | { readonly open: 'dismiss' };

/** What pressing the single button prepares. Nothing ever sends an order or moves money without the usual confirmation. */
export type LinePress = Draft | MoneyMove | Open | null;

/** One exact figure behind a sentence so every claim traces to a real decimal fact. */
export interface LineFigure {
  readonly name: string;
  readonly amount: Dec;
  readonly unit?: 'USDC' | 'share' | 'price' | 'size' | 'days' | 'hours';
}

/**
 * One short sentence with at most one button.
 *
 * Exact contract from the shared plan:
 * `{ id, moment, words, button, press, stake, until }`, plus optional metadata (`urgency`, `figures`, `unread`, `market`).
 */
export interface Line {
  /** Deterministic business key for this situation (used for silence tracking and notice deduplication, never random). */
  readonly id: string;
  readonly moment: Moment;
  /** One short sentence in plain words, grounded in exact figures (or an honest "can't be read"). */
  readonly words: string;
  /** Label of the single button, or `null` when no button is offered. */
  readonly button: string | null;
  /** What pressing the button prepares (`Draft`, `MoneyMove`, `Open`), or `null` to acknowledge/dismiss. */
  readonly press: LinePress;
  /** Money at stake in dollars as a non-negative exact decimal string (never a float). */
  readonly stake: Dec;
  /** Millisecond timestamp after which this line expires and must not speak; `null` while the underlying condition holds. */
  readonly until: Time | null;
  /**
   * Optional override when a moment speaks at a specific urgency tier (for example a `before` draft that triggers
   * a forced close vs. cuts into safe money). When omitted, derived canonically from `moment`.
   */
  readonly urgency?: Urgency;
  /** Exact figures backing `words`. */
  readonly figures?: readonly LineFigure[];
  /** True only when the line honestly reports that required facts could not be read rather than guessing. */
  readonly unread?: true;
  /** Optional market this line is about, for icons or routing on Home, Phone, and Desk. */
  readonly market?: MarketId | null;
  /** Only with `sold`, what the stop ended, since a short has a stop loss, and with `held`, which way the order went. */
  readonly side?: Side;
}

/**
 * Pure snapshot of everything the moments may read.
 * Plain data with explicit `now` so every speaker `(facts) => Line | null` is pure and deterministic for REPLAY.
 */
export interface Facts {
  /** Current clock in UTC milliseconds (explicit — never call `Date.now()` inside a speaker). */
  readonly now: Time;
  readonly mode?: 'practice' | 'test' | 'watching';
  readonly account: Known<Account>;
  readonly positions: Known<readonly Position[]>;
  readonly orders: Known<readonly Order[]>;
  readonly markets: Known<readonly Market[]>;
  readonly quotes: Known<Readonly<Record<MarketId, Quote>>>;
  readonly dangers: Known<readonly Danger[]>;
  /** Upcoming bills / money that must stay safe (unified per OPERATOR). */
  readonly bills?: Known<readonly Bill[]>;
  /** Explicit safe-money figure when resolved separately from `bills`. */
  readonly safeMoney?: Dec | null;
  readonly holds?: Known<readonly Hold[]>;
  readonly trades?: Known<readonly Trade[]>;
  readonly fills?: Known<readonly Fill[]>;
  readonly usualStop?: Known<Dec | null>;
  readonly places?: Known<readonly Place[]>;
  readonly gaps?: Known<readonly Gap[]>;
  readonly rules?: Known<Rules>;
  readonly leaving?: Known<Leaving>;
  readonly walk?: Known<Walk>;
  readonly reading?: Known<Reading>;
  /**
   * Each open market's worst adverse 24-hour move over the past year (from daily prices the app already reads).
   * Absent or missing a market -> unprotected trade sentences fall back explicitly to a 10% move.
   */
  readonly worstDay?: Readonly<Record<MarketId, WorstDayMove>>;
  /** Judge-verified wide stop prices for bare markets that hold jointly on their money (shared with walk-away and Raycast). */
  readonly stops?: Readonly<Record<MarketId, Dec>>;
  /** In-progress order draft and its preview (for `before`). */
  readonly draft?: Draft | null;
  readonly preview?: Preview | null;
  /** In-progress money transfer draft and its preview (for `loss`). */
  readonly moneyDraft?: MoneyMove | null;
  readonly moneyPreview?: MoneyPreview | null;
  /** Whether this person has ever traded before (false for a first-time trader). */
  readonly hasTraded?: boolean | null;
  /** True once "On a bad day" has already offered a daily limit once for this account. */
  readonly dayLimitOffered?: boolean;
  /** True once "How much money must stay safe?" has already been asked/set for this account. */
  readonly safeMoneyAsked?: boolean;
  /** Optional signal that the person is about to leave the page or go away. */
  readonly leavingNow?: boolean;
}

/** Pure function for one moment: exact decimals, `null` when nothing is worth saying, honest unread instead of a guess. */
export type Speaker = (facts: Facts) => Line | null;

/**
 * Pure silence memory: tracks how many times each line `id` (or moment) was ignored, plus explicit dismissals until `until`.
 * Ignored three times -> quiet, except `'forced'` (a forced close is near), which is never silenced.
 */
export interface Silence {
  readonly ignored: Readonly<Record<string, number>>;
  readonly until?: Readonly<Record<string, Time>>;
}

/**
 * Exposed on `plug.lines` so `base/command` (ASK) and `ui/` (Desk, Home, Phone) consume the single winning verdict
 * without importing `live/`. Stays behind the off-by-default switch `one-line` until turned on.
 */
export type Soon = 'comes' | 'maybe' | 'no';
export interface Lines {
  /** Whether the `one-line` switch is active (false by default for everybody). */
  readonly on: boolean;
  /** Single winning line for the current account state, or `null` when calm or when `on` is false. */
  readonly now: Live<Line | null>;
  /**
   * Whether a sentence may still follow while `now` has none, so that its place can be kept free. `comes`: there is something to say, and a sum or a
   * choice of this person in it is still being read. `maybe`: what decides it hasn't answered yet. Absent: nothing follows.
   */
  readonly soon?: Live<Soon>;
  /** Each open market's worst 24-hour adverse move over the past year from daily prices, shared with search answers. */
  readonly worstDay?: Live<Readonly<Record<MarketId, WorstDayMove>>>;
  /** Judge-verified wide stop prices for bare markets that hold jointly on their money, shared with search answers. */
  readonly stops?: Live<Readonly<Record<MarketId, Dec>>>;
  /** Single winning line with an in-progress order or money draft included, or `null` when calm or off. */
  withDraft?(draft: Draft | MoneyMove | null, preview?: Preview | null): Line | null;
  /** Record that the person ignored or closed this line without acting (3 ignores silence non-forced lines). */
  ignore(line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>): void;
  /** Explicitly acknowledge/dismiss a non-forced line (for example `[OK]` on a reached day limit, quiet until `line.until`). */
  dismiss(line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>): void;
}

/** What a stop of theirs did in the last twelve hours, for whoever asks. Not known: it can't be read, or there is no fresh price. */
export type StopSoldNow =
  | {
      readonly is: 'sold';
      /** What it ended: a long or a coin was sold, a short was bought back. */
      readonly side: Side;
      /** Word for word what Home says, where the price has gone on. */
      readonly words: string;
      /** As they are written in `words`: "49,000", without its dollar sign, and "1.5 BTC". */
      readonly price: string;
      readonly size: string;
      /** It sold at more than one price, and `price` is their average. */
      readonly average: boolean;
      /** Whether the price has gone on since: lower than a long was sold at, higher than a short was bought back at. */
      readonly than: 'further' | 'under a cent' | 'not further';
      /** Only with `further`: how much less that size is worth now, or how much more it costs, in dollars. Never how far the price went. */
      readonly by: Dec | null;
      /** The price now, written like `price`. */
      readonly now: string;
      readonly until: Time;
    }
  /** Only a part of a trade was ended. The app doesn't compare that with the price now. */
  | { readonly is: 'part'; readonly side: Side; readonly until: Time }
  | { readonly is: 'none' };
