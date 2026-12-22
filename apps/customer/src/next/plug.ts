/**
 * THE PLUG: everything a screen may know and do. A screen imports this file (and `base/`), never an engine.
 *
 * Two engines fill it. `practice` trades play money against the real market's live public prices. `live` is INTAFACED's own
 * services on a test network. A screen can't tell them apart except through `mode`, so a screen that works on the first
 * is the screen that ships.
 *
 * Whoever needs a field that is missing adds it here, optional, with a comment, and says so in the report. Nobody renames
 * or removes one alone: this file is the same in the app and in the design ground.
 */
import type { MarketsPart } from './plug/markets.ts';
import type { Money } from './plug/money.ts';
import type { Person } from './plug/person.ts';
import type { Rest } from './plug/rest.ts';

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
  /** `commodity` is what is neither a metal nor money: oil, gas, wheat. */
  group: 'crypto' | 'stock' | 'index' | 'metal' | 'commodity' | 'currency';
  /** Takes orders now. If not, `closed` says why in a few plain words. */
  open: boolean;
  closed: string | null;
  maxLeverage: number | null;
  sizeStep: Dec;
  /** The price step depends on the price. */
  priceStep(near: Dec): Dec;
  /** The smallest order, in the quote currency. */
  minValue: Dec;
  /** This market doesn't share the account's margin: its positions stand on their own. */
  isolatedOnly?: boolean;
  /** Rules that couldn't be read (a visitor's services don't say them). Such a field holds no answer: never show it as zero or as none. */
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
  /** The market didn't say which side hit; `side` then means nothing. */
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
  /** The one step that gets them going again: start the session, change the network, connect the wallet. */
  next?: { words: string; start(): Promise<void> };
}

export interface Account {
  equity: Dec;
  /** What a new trade may use. */
  free: Dec;
  /** What may leave today. */
  withdrawable: Dec;
  marginUsed: Dec;
  openProfit: Dec;
  today: { change: Dec; share: Dec | null } | null; // share "0.0053" is +0.53 %. The last 24 hours, without deposits and withdrawals
  /** Everything the person owns: this account, plus coins and dollars that lie elsewhere. It equals the sum of `holdings`. */
  everything?: Dec;
  /** From outside and not yet here, or gone to somebody and not yet there: counted in no other figure here. Between own places it is in `everything`. */
  moving?: { in: Dec; out: Dec };
  /** The exchange didn't say it; the field then holds no answer. */
  unread?: readonly 'withdrawable'[];
}

export type Side = 'long' | 'short';

/** A stop or a target on an open position. */
export interface Exit {
  orderId: string;
  trigger: Dec;
  /** What the whole trade makes or loses if it fires, fees included. */
  result: Dec | null;
  /** Only when it closes a part: "0.4" is 40 % of the position. */
  covers?: Dec;
}
/**
 * Every stop and target that belongs to a position, also the ones that don't protect it yet. Only `armed` protects.
 * `waiting`: until its entry fills. `asked`: sent, no answer yet. `lost`: it should stand at the exchange and doesn't.
 */
export interface Guard {
  orderId: string;
  kind: 'stop' | 'target';
  trigger: Dec;
  limit?: Dec;
  /** How much of the position it covers, in base. */
  covers: Dec;
  state: 'armed' | 'waiting' | 'asked' | 'lost';
  rests: 'exchange' | 'ours';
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
  guards?: readonly Guard[];
  /** `unknown`: the guards couldn't be read. Then nobody may say "no stop". */
  guardsRead?: 'known' | 'old' | 'unknown';
  /** The whole trade so far: paid in fees and funding (below zero is received), and `taken` out by closing a part. */
  paid: { fees: Dec; funding: Dec } | null;
  taken?: Dec;
  openedAt: Time | null;
  /** What couldn't be read. A null there is no answer: never "can't be liquidated", never "cost nothing". For stops see `guardsRead`. */
  unread?: readonly ('liquidation' | 'paid')[];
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
  /** We don't know when it was placed; `at` is when it was read. */
  undated?: true;
  /** An entry that waits for a price looks like a stop and is the opposite: never draw it as protection. */
  role?: 'entry' | 'stop' | 'target';
  /** The order this one waits for. */
  waitsFor?: string;
  /** For a limit order: the stop and the target that start the moment any part of it fills. */
  stop?: Dec | null;
  target?: Dec | null;
}
/** An order that is over, and why. */
export interface Past {
  order: Order;
  ended: 'filled' | 'cancelled' | 'refused' | 'expired' | 'failed';
  words: string;
  at: Time;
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
  /** Between two of the person's own places: it is theirs and counts in `everything`, and it lies at `where` as soon as it arrives. */
  onItsWay?: true;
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
/** Why the account is worth more or less than at the start of the range. The parts carry their sign (fees and withdrawals are negative) and add up to `to - from`. */
export interface Change {
  from: Dec;
  to: Dec;
  deposits: Dec;
  withdrawals: Dec;
  trading: Dec;
  coins: Dec;
  funding: Dec;
  fees: Dec;
  /** What a reader has to know about this split, in one short sentence. */
  note?: string;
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

/** Something a person doesn't see on their present site, from their own trades. Exact, and only over the time it names. */
export interface Insight {
  id: 'costs' | 'stops';
  /** One or two sentences: "Fees and funding took 1,204.00 USDC in the last 30 days. What was closed made 3,020.00 USDC before that." */
  words: string;
  since: Time;
  until: Time;
  figures: readonly { name: string; amount: Dec }[]; // in USDC, signed
}

/** What became of the address somebody pasted, also when it came with the link (`?watch=0x…`). Null: nobody looks. */
export interface Looking {
  state: 'opening' | 'open' | 'refused';
  address: string;
  /** Why not, and what to do instead; or something to know about the account that opened. */
  words: string | null;
}

/** A public account anybody may look at. `name` is ours and says what is to see there. */
export interface Example {
  address: string;
  name: string;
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
      /** Waits until the market gets there. */
      when?: Dec;
      /** `rests` when absent. */
      lasts?: 'rests' | 'now or never' | 'maker only' | { until: Time };
      closesOnly?: boolean;
      /** How far a market order may run from the best price, as a share. The person's own setting when absent. */
      slip?: Dec;
    }
  /** `share` "0.5" is half. `F` held closes all of it and cancels that market's orders, so that no old order opens it again. */
  | {
      do: 'close';
      market: MarketId;
      share: Dec;
      kind: 'market' | 'limit';
      price?: Dec;
      stopTo?: 'entry' | Dec;
      orders?: 'cancel' | 'keep';
      slip?: Dec;
    }
  | { do: 'flip'; market: MarketId }
  | { do: 'close all'; except?: readonly MarketId[]; only?: readonly MarketId[] }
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
  /** What it does to the position that is there now. */
  effect?: 'opens' | 'adds' | 'shrinks' | 'closes' | 'turns';
  /** Protection the person loses with it. Say it before they confirm. */
  removes?: readonly ('stop' | 'target')[];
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
  /** What moved since the last review of the same draft. Show it, and ask for a new press. */
  readonly changed?: readonly string[];
}
/** Nothing went out. */
export interface Refused {
  readonly refused: string; // a stable code
  readonly words: string;
}
export type Outcome =
  | {
      result: 'accepted';
      filled: Dec;
      price: Dec | null;
      orders: readonly string[];
      protected: boolean;
      /** When one press was several orders, each with its own answer. "All clear" only when every part is done. */
      parts?: readonly { market: MarketId; words: string; state: 'done' | 'refused' | 'unanswered' }[];
    }
  | { result: 'refused'; code: string; words: string }
  /** It may have gone out. The market stays held until the engine knows, and nothing sends it again. */
  | { result: 'unanswered'; words: string };

/**
 * A market that takes no new order, because the last one may still arrive. It survives a reload and holds in every tab.
 * It ends only when the exchange shows the order or says that it can never come, never because time has passed.
 */
export interface Hold {
  market: MarketId;
  since: Time;
  words: string;
  orderId?: string;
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
  /** Ways to go on typing. Each is the whole line, so a screen puts it in place of what is there. */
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
  /** Of the trading account, so that it ends at `equity`. With `of: 'everything'` it ends at `everything`. */
  worth(range: Range, of?: 'trading' | 'everything'): Live<readonly Point[]>;
  change(range: Range, of?: 'trading' | 'everything'): Live<Change>;
  holdings: Live<readonly Holding[]>;
  positions: Live<readonly Position[]>;
  orders: Live<readonly Order[]>;
  fills: Live<readonly Fill[]>;
  trades?: Live<readonly Trade[]>; // newest first
  past?: Live<readonly Past[]>; // orders that are over, newest first
  events: Live<readonly Event[]>;
  dangers: Live<readonly Danger[]>;
  /** Known only where the past is known: today on a public account that is watched. */
  insights?: Live<readonly Insight[]>;
  holds: Live<readonly Hold[]>;
  watchlist: Live<readonly MarketId[]> & { set(next: readonly MarketId[]): void };

  preview(draft: Draft): Preview;
  whatIf(prices: Readonly<Record<MarketId, Dec>>): WhatIf;
  say(text: string, here: MarketId | null): Said;
  /**
   * Reads everything again, checks every rule and fixes the result for the person to see. No market order on a price older
   * than 15 seconds. A close is never refused because a read failed: it can only make a position smaller.
   */
  review(draft: Draft): Promise<Reviewed | Refused>;
  /** Sending the same `Reviewed` twice is one order. */
  send(reviewed: Reviewed): Promise<Outcome>;

  /**
   * "Paste your address and see your own positions." The product opens again on that public account, read only:
   * `mode` is `watching` and every draft is refused. `null` goes back to your own. Absent where it can't be done.
   */
  look?(
    address: string | null,
  ): Promise<{ address: string; /** Said once: "That was a key that signs orders. …" */ words?: string } | Refused>;
  /** Public accounts for whoever has no address at hand. They open even without a network. */
  examples?: readonly Example[];
  looking?: Live<Looking | null>;

  /** What a person set up (layouts, keys, sizes, drawings). It belongs to their account and follows them to the next machine. */
  kept?<T>(name: string, first: T): Live<T> & { set(next: T): void };
  /** Home, Markets, a coin's page, search, lists, price alerts, messages, and buying without the desk: `plug/markets.ts`. */
  daily?: MarketsPart;
  /** The door, the first minutes and the account: signing in, security, devices, keys, notes, settings. See `plug/person.ts`. */
  person?: Person;
  /** What the person has, what may leave and what is on its way: `plug/money.ts`. */
  money?: Money;
  /** The journal, a person's own rules, agents, help and status: `plug/rest.ts`. */
  rest?: Rest;
  /** Practice only: forget everything this person did and begin again. */
  again?(): Promise<void>;
}
