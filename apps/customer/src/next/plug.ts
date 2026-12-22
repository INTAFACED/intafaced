/**
 * THE PLUG: everything a screen may know and do. A screen imports this file (and `base/`), never an engine.
 *
 * Two engines fill it. `practice` trades play money against the real market's live public prices. `live` is INTAFACED's own
 * services on a test network. A screen can't tell them apart except through `mode`, so the screen Nino picks is the screen
 * that ships.
 *
 * Whoever needs a field that is missing adds it here, optional, with a comment, and says so in the report. Nobody renames
 * or removes one without telling OPERATOR.
 */

/** An exact amount as text: "0.25", "45048.5". Never a float. `base/dec.ts` adds and compares it, `base/format.ts` draws it. */
export type Dec = string;
/** "BTC-PERP", "PURR-USDC", "xyz:TSLA-PERP": the engine's own name for a market. */
export type MarketId = string;
/** Milliseconds since 1970, UTC. */
export type Time = number;

/**
 * What the engine knows, and how sure it is. A screen shows `old` with its age, and never turns `loading` or `unknown`
 * into zero, into an empty list or into a missing position.
 */
export type Known<T> =
  { is: 'known'; value: T; at: Time } | { is: 'old'; value: T; at: Time } | { is: 'loading' } | { is: 'unknown'; why: string };

/** A value that lives. Made for React's `useSyncExternalStore`: `read` returns the same object until something changes. */
export interface Live<T> {
  read(): Known<T>;
  watch(onChange: () => void): () => void;
}

// ---------------------------------------------------------------- the market

export interface Market {
  id: MarketId;
  base: string; // "BTC"
  quote: string; // "USDC"
  name: string | null; // "Bitcoin"
  kind: 'perp' | 'spot';
  group: 'crypto' | 'stock' | 'index' | 'metal' | 'currency';
  /** Takes orders now. If not, `closed` says why in a few plain words. */
  open: boolean;
  closed: string | null;
  maxLeverage: number | null;
  sizeStep: Dec;
  /** The price step depends on the price. */
  priceStep(near: Dec): Dec;
  /** The smallest order, in the quote currency. */
  minValue: Dec;
  /** The rules that only a signed-in person's read names; until then these fields hold no answer. */
  unread?: readonly ('minValue' | 'maxLeverage')[];
}

export interface Quote {
  mark: Dec;
  last: Dec | null;
  index: Dec | null;
  bid: Dec | null;
  ask: Dec | null;
  /** "0.0170" is +1.70 %. */
  change24h: Dec | null;
  high24h: Dec | null;
  low24h: Dec | null;
  volume24h: Dec | null; // in quote
  openInterest: Dec | null; // in quote
  /** Positive: longs pay shorts. Null on a spot market. */
  funding: { rate: Dec; everyHours: number; next: Time } | null;
}

export interface Level {
  price: Dec;
  size: Dec;
}
/** Best price first on both sides. */
export interface Book {
  bids: readonly Level[];
  asks: readonly Level[];
}
export interface Print {
  id: string;
  at: Time;
  price: Dec;
  size: Dec;
  /** The side that hit the book. */
  side: 'buy' | 'sell';
  /** The market did not say which side it was; `side` then means nothing. */
  unsided?: true;
}
/** For drawing only, so these are plain numbers. Never work out money from them. */
export interface Candle {
  t: Time;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}
export type Step = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w';

// ---------------------------------------------------------------- the person

export interface Who {
  /** A visitor sees the whole market and may try everything in practice. Only what is private needs a sign-in. */
  as: 'visitor' | 'person';
  name: string | null;
  /** Why this person can't trade right now, in plain words; null when they can. */
  blocked: string | null;
}

export interface Account {
  equity: Dec;
  /** What a new trade may use. */
  free: Dec;
  /** What may leave today. */
  withdrawable: Dec;
  marginUsed: Dec;
  openProfit: Dec;
  today: { change: Dec; share: Dec | null } | null; // share "0.0053" is +0.53 %
  /** On its way in or out, and counted in no other figure here. */
  moving?: { in: Dec; out: Dec };
  /** The trading venue did not say it; the field then holds no answer. */
  unread?: readonly 'withdrawable'[];
}

export type Side = 'long' | 'short';

/** A stop or a target on an open position. */
export interface Exit {
  orderId: string;
  trigger: Dec;
  /** What the whole trade makes or loses if it fires, fees included. */
  result: Dec | null;
}
export interface Position {
  market: MarketId;
  side: Side;
  size: Dec; // in base, always positive
  entry: Dec;
  mark: Dec;
  value: Dec;
  /** Open profit, and as a share of the margin. */
  profit: Dec;
  share: Dec | null;
  margin: Dec;
  leverage: Dec;
  marginMode: 'cross' | 'isolated';
  liquidation: Dec | null;
  /** How far the price is from liquidation: "0.099" is 9.9 %. */
  room: Dec | null;
  stop: Exit | null;
  target: Exit | null;
  /** What it has cost since it was opened; below zero means that it earned that. */
  paid: { fees: Dec; funding: Dec } | null;
  openedAt: Time | null;
  /** What could not be read. A null in one of these says nothing: never show it as "no stop" or "can't be liquidated". */
  unread?: readonly ('exits' | 'liquidation' | 'paid')[];
}
export interface Order {
  id: string;
  market: MarketId;
  side: 'buy' | 'sell';
  kind: 'limit' | 'market' | 'stop' | 'target';
  size: Dec;
  filled: Dec;
  price: Dec | null;
  trigger: Dec | null;
  closesOnly: boolean;
  at: Time;
  /** When it was placed is not known; `at` is when it was read. */
  undated?: true;
}
export interface Fill {
  id: string;
  market: MarketId;
  side: 'buy' | 'sell';
  size: Dec;
  price: Dec;
  fee: Dec;
  /** What this fill realised, when it closed something. */
  profit: Dec | null;
  at: Time;
}
/** One whole trade from opening to closing, however many fills it took. */
export interface Trade {
  id: string;
  market: MarketId;
  side: Side;
  /** The largest it was. */
  size: Dec;
  entry: Dec;
  exit: Dec;
  openedAt: Time;
  closedAt: Time;
  /** What it earned, fees and funding included. The only answer to that question anywhere in the product. */
  result: Dec;
  ended: 'by hand' | 'stop' | 'target' | 'liquidation';
}
/** Coins the person owns, wherever they lie. */
export interface Holding {
  asset: string;
  name: string | null;
  amount: Dec;
  price: Dec | null;
  value: Dec | null;
  change24h: Dec | null;
  where: 'wallet' | 'trading' | 'spending';
}
export interface Event {
  id: string;
  at: Time;
  what: 'deposit' | 'withdrawal' | 'trade' | 'stop' | 'target' | 'liquidation' | 'funding' | 'fee' | 'transfer';
  /** A few plain words: "BTC long opened". */
  words: string;
  market: MarketId | null;
  amount: Dec | null; // in quote, signed
  state: 'done' | 'on its way' | 'failed';
}
export type Range = '1D' | '1W' | '1M' | '3M' | '1Y' | 'ALL';
export interface Point {
  t: Time;
  v: number; // for drawing only
}
/** Why the account is worth more or less than at the start of the range. The parts add up to `to - from`. */
export interface Change {
  from: Dec;
  to: Dec;
  deposits: Dec;
  withdrawals: Dec;
  trading: Dec;
  coins: Dec;
  funding: Dec;
  fees: Dec;
}

/** What could hurt this person, worst first. Arithmetic only, no guess. `fix` is one step away from its review. */
export interface Danger {
  kind: 'no stop' | 'near liquidation' | 'one way' | 'closed market' | 'funding' | 'crash';
  market: MarketId | null;
  words: string;
  /** The most it would cost, when that can be worked out. */
  cost: Dec | null;
  fix: Draft | null;
}

// ---------------------------------------------------------------- doing something

/** How big: in the coin, in dollars, or by the most this trade may lose at its stop, fees included. */
export type Size = { in: 'base'; amount: Dec } | { in: 'quote'; amount: Dec } | { in: 'risk'; amount: Dec };

/** What a person is about to do. A new trade always says something about its stop: a price, or 'none' in so many words. */
export type Draft =
  | {
      do: 'open';
      market: MarketId;
      side: Side;
      size: Size;
      kind: 'market' | 'limit';
      price?: Dec; // for a limit
      leverage?: Dec;
      stop: Dec | 'none';
      target: Dec | 'none';
    }
  | { do: 'close'; market: MarketId; share: Dec; kind: 'market' | 'limit'; price?: Dec; stopTo?: 'entry' | Dec } // share "0.5" is half
  | { do: 'flip'; market: MarketId }
  | { do: 'close all'; except?: readonly MarketId[] }
  | { do: 'protect'; market: MarketId; stop: Dec | 'none' | 'keep'; target: Dec | 'none' | 'keep' }
  | { do: 'change order'; orderId: string; price?: Dec; size?: Dec }
  | { do: 'cancel'; orders: readonly string[] | 'all'; market?: MarketId }
  | { do: 'leverage'; market: MarketId; leverage: Dec; marginMode: 'cross' | 'isolated' }
  | { do: 'withdraw'; asset: string; amount: Dec; to: string };

export interface Problem {
  /** The field it belongs to, so that a screen can say it there. */
  field: 'size' | 'price' | 'stop' | 'target' | 'leverage' | 'market' | 'account' | 'to';
  words: string;
  /** `stops` means it can't be reviewed. `warns` is shown and can be accepted. */
  weight: 'stops' | 'warns';
}
export interface Short {
  equity: Dec;
  free: Dec;
  marginUsed: Dec;
}
/** What the draft would do, from what is known this moment. Cheap: ask on every key press and every move of the pointer. */
export interface Preview {
  problems: readonly Problem[];
  size: Dec | null;
  value: Dec | null;
  margin: Dec | null;
  /** The average price it would get in the book now, and what that costs against the best price. */
  price: Dec | null;
  slippage: Dec | null;
  /** No market order may cross this price. */
  worst: Dec | null;
  fee: Dec | null;
  liquidation: { before: Dec | null; after: Dec | null };
  ifStop: Dec | null;
  ifTarget: Dec | null;
  before: Short;
  after: Short;
}

declare const sealed: unique symbol;
/** What the person confirmed, fixed. Only the engine can make one, and only this can be sent. */
export interface Reviewed {
  readonly [sealed]: true;
  readonly id: string;
  readonly draft: Draft;
  readonly preview: Preview;
  /** One plain sentence: "Buy 0.25 BTC at market, stop at 44,200. The most you lose is 214.30 USDC." */
  readonly words: string;
  /** After this moment it can't be sent any more; review again. */
  readonly until: Time;
}
/** Nothing went out. */
export interface Refused {
  readonly refused: string; // a stable code
  readonly words: string;
}
export type Outcome =
  | { result: 'accepted'; filled: Dec; price: Dec | null; orders: readonly string[]; protected: boolean }
  | { result: 'refused'; code: string; words: string }
  /** It may have gone out. The market stays held until the engine knows, and nothing sends it again. */
  | { result: 'unanswered'; words: string };

export interface Hold {
  market: MarketId;
  since: Time;
  words: string;
}

/** The whole account at other prices: point at a price in the chart, and everything answers. */
export interface WhatIf {
  equity: Dec;
  openProfit: Dec;
  free: Dec;
  positions: readonly { market: MarketId; profit: Dec; ends: 'stop' | 'target' | 'liquidation' | null }[];
}

/** "long btc risk 200 stop 44200 target 2r" */
export interface Said {
  draft: Draft | null;
  /** What it understood, word by word, so that a screen can colour it. */
  parts: readonly { text: string; means: string | null }[];
  problems: readonly Problem[];
  /** Ways to go on typing. */
  next: readonly string[];
}

// ---------------------------------------------------------------- the plug

export interface Plug {
  /** `practice`: play money at real prices. `test`: INTAFACED on a test network. `watching`: somebody's public address, read only. */
  readonly mode: 'practice' | 'test' | 'watching';

  who: Live<Who>;
  markets: Live<readonly Market[]>;
  quotes: Live<Readonly<Record<MarketId, Quote>>>;
  quote(market: MarketId): Live<Quote>;
  /** `group` joins levels, for example "10". */
  book(market: MarketId, group?: Dec): Live<Book>;
  prints(market: MarketId): Live<readonly Print[]>; // newest first
  candles(market: MarketId, step: Step): Live<readonly Candle[]> & { older(): Promise<boolean> };

  account: Live<Account>;
  worth(range: Range): Live<readonly Point[]>;
  change(range: Range): Live<Change>;
  holdings: Live<readonly Holding[]>;
  positions: Live<readonly Position[]>;
  orders: Live<readonly Order[]>;
  fills: Live<readonly Fill[]>;
  trades?: Live<readonly Trade[]>; // newest first
  events: Live<readonly Event[]>;
  dangers: Live<readonly Danger[]>;
  holds: Live<readonly Hold[]>;
  watchlist: Live<readonly MarketId[]> & { set(next: readonly MarketId[]): void };

  preview(draft: Draft): Preview;
  whatIf(prices: Readonly<Record<MarketId, Dec>>): WhatIf;
  say(text: string, here: MarketId | null): Said;
  /** Reads everything again, checks every rule and fixes the result for the person to see. */
  review(draft: Draft): Promise<Reviewed | Refused>;
  /** Sending the same `Reviewed` twice is one order. */
  send(reviewed: Reviewed): Promise<Outcome>;

  /**
   * "Paste your address and see your own positions." The product opens again on that public account, read only:
   * `mode` is `watching` and every draft is refused. `null` goes back to your own. Absent where it can't be done.
   */
  look?(address: string | null): Promise<{ address: string } | Refused>;
}
