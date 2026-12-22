/**
 * THE PLUG, part two: Home, Markets, the page of one coin, search, lists, price alerts, messages, and buying without the desk.
 * It hangs in `Plug` as the one optional field `daily`. `old/markets.md` says what each part protects and what answers it.
 *
 * What the plug already answers isn't asked here again: a price is `plug.quote(id)`, what a person has is `plug.holdings`,
 * what happened to the account is `plug.events`, and only `plug.review` and `plug.send` move money.
 */
import type { Dec, Draft, Live, Market, MarketId, Problem, Refused, Time } from '../plug.ts';

/** It is saved. A `Refused` says why it isn't, and then nothing changed. */
export type Done = { done: true } | Refused;

// ---------------------------------------------------------------- what there is

/**
 * One thing people know by one name: Bitcoin, NVIDIA, gold. It may trade in several markets (bitcoin does in five), and a
 * list, a search or a page shows it once.
 */
export interface Asset {
  /** Its own name in an address: "BTC". */
  id: string;
  symbol: string;
  /** Null: we know the short name only. Show that, and never guess. */
  name: string | null;
  group: Market['group'];
  /** The market that speaks for its price: the one that trades most. Its price, change and chart are this asset's. */
  main: MarketId;
  /** All its markets, `main` first. */
  markets: readonly MarketId[];
  /** Where a person can buy it and own it. Null: its price can be traded on the desk, but nobody can own it here. */
  own: MarketId | null;
  /**
   * What it is, in two true sentences. For a share, an index, a metal the second one says that you trade its price here and
   * own nothing of it: show it wherever somebody trades one for the first time. Null: we have nothing checked to say.
   */
  about: readonly [string, string] | null;
}

export interface Found {
  asset: Asset;
  /** Why it is here when its name doesn't say so: "Korean company" for Samsung when somebody types "korea". */
  why: string | null;
}

/**
 * What moved in the last 24 hours. Only what really trades and has a price that can be trusted; each asset once. The order
 * is worked out again every 15 seconds at most, so that rows don't jump. How far it moved is `plug.quote(asset.main)`.
 */
export interface Moved {
  up: readonly Asset[]; // most first
  down: readonly Asset[];
  busy: readonly Asset[]; // most money first
  /** Of all that was counted: how many rose, how many fell. */
  rose: number;
  fell: number;
}

/** "While you were away": the prices when this person last looked, so that a screen can say what became of their coins. */
export interface Away {
  since: Time;
  /** Their lists, coins and positions, the largest move first. `change` "0.031" is +3.1 % since then. */
  moved: readonly { asset: Asset; from: Dec; change: Dec }[];
  /** What they were told in the meantime, newest first. */
  told: readonly Message[];
}

// ---------------------------------------------------------------- lists

export interface List {
  id: string;
  name: string;
  /** In the person's own order. One that is gone from `plug.markets` stays here: show it as not listed, never drop it silently. */
  markets: readonly MarketId[];
}
/** `add` puts it at the end, or does nothing when it is there. `order` must hold the same markets; what it leaves out goes last. */
export interface ListChange {
  name?: string;
  add?: readonly MarketId[];
  remove?: readonly MarketId[];
  order?: readonly MarketId[];
}

// ---------------------------------------------------------------- price alerts

/**
 * `watching`: it will ring. `blind`: it is on, but there is no price to watch now, so it can't ring: say so loudly, with `why`.
 * `rang`: it did its work once. `paused`: by hand. `stopped`: we paused it because it rang too often. `ended`: its last day passed.
 */
export type AlertState = 'watching' | 'blind' | 'rang' | 'paused' | 'stopped' | 'ended';
export interface Alert {
  id: string;
  market: MarketId;
  price: Dec;
  /** `up`: rings when the price rises to it. `down`: when it falls to it. */
  way: 'up' | 'down';
  /** The person's own words, shown when it rings. */
  note: string | null;
  /** False: rings once. True: every time the price crosses it again. */
  again: boolean;
  until: Time | null;
  state: AlertState;
  why: string | null;
  /** The last time it rang, and the price it saw then. */
  rang: { at: Time; price: Dec } | null;
}
/** The way follows from the price now: above it is `up`. */
export interface AlertAsk {
  market: MarketId;
  price: Dec;
  note?: string | null;
  again?: boolean;
  until?: Time | null;
}
/** What it would do. Cheap: ask while the line is dragged. */
export interface AlertLook {
  way: Alert['way'] | null;
  /** How far the price still has to go: "0.041" is 4.1 %. */
  away: Dec | null;
  /** In words, when it can't be set: no price now, already there, or the same alert exists. */
  problem: string | null;
}
export interface Alerts {
  /** Newest first. Also the ones that rang, until the person removes them. */
  list: readonly Alert[];
  /** `always`: our service watches, also when every page is closed. `while open`: only this browser does. Say it where one is set. */
  watched: 'always' | 'while open';
  /** How many more this person may set. Null: no limit known. */
  room: number | null;
}
/** The ways an alert reaches a person. `here` is the app itself and can't be switched off. */
export interface Way {
  id: 'here' | 'push' | 'email';
  /** `ask`: the person has to allow it or confirm the address first. `down`: we can't send this way now. */
  state: 'on' | 'off' | 'ask' | 'down';
  words: string;
}

// ---------------------------------------------------------------- messages

/** Something the product tells a person. What happened to the account itself is in `plug.events`. */
export interface Message {
  id: string;
  at: Time;
  about: 'alert' | 'order' | 'money' | 'security' | 'news';
  title: string;
  words: string;
  market: MarketId | null;
  /** `act`: the person has to do something. `urgent`: now. */
  weight: 'calm' | 'act' | 'urgent';
  read: boolean;
}
export interface Inbox {
  /** Newest first, as far as they were loaded. */
  list: readonly Message[];
  /** Of all messages, also the ones that aren't loaded. */
  unread: number;
}

/**
 * What this person still has to do, the most pressing first. `start` are the first steps of a new person, and they leave the
 * list together when all are done. `now` can't wait: money that can't move, a check that asks for something.
 */
export interface Todo {
  /** The first steps are some of "money", "trade", "stop", "alert" and "passkey": a screen knows where each one goes. */
  id: string;
  kind: 'start' | 'now';
  title: string;
  words: string;
  /** `unknown`: we couldn't look. Never show that as open or as done. */
  state: 'open' | 'done' | 'unknown';
}

// ---------------------------------------------------------------- buy, sell, convert

/**
 * One question for all three: dollars into a coin is buying, a coin into dollars is selling. Give `give` or `get`, not both.
 * With `at` it waits for that price or better.
 */
export type SwapAsk = { from: string; to: string; at?: Dec } & ({ give: Dec | 'all' } | { get: Dec });
/** What it would do, from what is known this moment. Cheap: ask on every key press. */
export interface Swap {
  /** `stops`: there is no `draft`. */
  problems: readonly Problem[];
  /** What leaves the account, and what arrives, with every fee counted. The figures of the draft, so a step may make them differ from what was typed. */
  gives: { asset: string; amount: Dec } | null;
  gets: { asset: string; amount: Dec } | null;
  /** If the price runs while it goes out: the most a buyer gives, or the least a seller gets. It can't be worse. */
  worst: Dec | null;
  /** One coin, in dollars, on average. */
  price: Dec | null;
  /** All it costs against the middle price of now: our fee and the exchange's, and the gap between buyers and sellers. In dollars. `fee` is a part of it. */
  cost: Dec | null;
  fee: Dec | null;
  /** The smallest amount of `from` that can go. Offer it when somebody types less. */
  smallest: Dec | null;
  /** Hand it to `plug.review`, show what comes back, and hand that to `plug.send`. There is no other way to buy. */
  draft: Draft | null;
}

// ---------------------------------------------------------------- the visitor

/**
 * Where what a person does here is kept. `account`: it follows them. `device`: it works now and lives in this browser only;
 * signing in takes it along. `sign in`: it needs an account first.
 */
export type Kept = 'account' | 'device' | 'sign in';
export interface May {
  lists: Kept;
  alerts: Kept;
  messages: Kept;
  buy: Kept;
}

// ---------------------------------------------------------------- the field in the plug

export interface MarketsPart {
  may: Live<May>;

  /** Everything there is, what trades most first. */
  assets: Live<readonly Asset[]>;
  /** By its id, or by any of its markets. */
  asset(id: string): Live<Asset>;
  /** The way people say it: "nvidia", "korea", "gold", "btc". Best first; nothing typed gives nothing. */
  find(text: string, most?: number): readonly Found[];
  moved(group?: Market['group']): Live<Moved>;
  /** Null: this is the first visit, or they never left. */
  away: Live<Away | null>;

  /** The first list is `plug.watchlist`: the same markets in the same order. It can't be dropped. */
  lists: Live<readonly List[]> & {
    make(name: string, markets?: readonly MarketId[]): Promise<List | Refused>;
    /** Says what changes and not the whole list, so that another tab or machine loses nothing. */
    change(id: string, what: ListChange): Promise<Done>;
    /** Its alerts stay. */
    drop(id: string): Promise<Done>;
  };

  alerts: Live<Alerts> & {
    look(ask: AlertAsk): AlertLook;
    /** The alert as it was saved, never as it was asked. Without an answer the engine reads the list again before it says anything. */
    make(ask: AlertAsk): Promise<Alert | Refused>;
    /** Another price turns on one that rang. */
    change(id: string, what: Partial<Omit<AlertAsk, 'market'>>): Promise<Alert | Refused>;
    pause(id: string, paused: boolean): Promise<Done>;
    remove(id: string): Promise<Done>;
    ways: Live<readonly Way[]>;
    /** Asks for the permission when it needs one. Call it from a press. */
    turn(way: Way['id'], on: boolean): Promise<Done>;
  };

  inbox: Live<Inbox> & {
    /** They were read: these, or all of them. */
    mark(which: readonly string[] | 'all'): Promise<Done>;
    /** False: there are no older ones. */
    older(): Promise<boolean>;
    /** Calls once for each new message, in one tab only: for the sound and the note that slides in. */
    arrives(hear: (message: Message) => void): () => void;
  };

  todo: Live<readonly Todo[]>;

  swap(ask: SwapAsk): Swap;
}
