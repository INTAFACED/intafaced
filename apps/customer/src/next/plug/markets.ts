/**
 * THE PLUG, part two: Home, Markets, the page of one coin, search, lists, price alerts, messages, and buying without the desk.
 * It hangs in `Plug` as the one optional field `daily`. `old/markets.md` says what each part protects and what answers it.
 *
 * What the plug already answers isn't asked here again: a price is `plug.quote(id)`, what a person has is `plug.holdings`,
 * what happened to the account is `plug.events`, and only `plug.review` and `plug.send` move money.
 */
import type { Watch } from '@intafaced/contracts/alert-watch';
import type { Dec, Draft, Live, Market, MarketId, Problem, Refused, SinceClose, Time } from '../plug.ts';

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
   * Where a long or a short on it goes: its futures market, of several the one that trades most. It isn't always `main`: bitcoin the
   * coin can trade more than its future. Null: it has none, and nobody can long or short it here.
   */
  future: MarketId | null;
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
  /** What was traded in all of them in 24 hours. */
  traded?: Dec;
}

/** "While you were away": the prices when this person last looked, so that a screen can say what became of their coins. */
export interface Away {
  since: Time;
  /** Their lists, coins and positions, the largest move first. `change` "0.031" is +3.1 % since then. */
  moved: readonly { asset: Asset; from: Dec; change: Dec }[];
  /** What they were told in the meantime, newest first. */
  told: readonly Message[];
  /** It couldn't be read; the field then holds no answer. */
  unread?: readonly 'told'[];
}

// ---------------------------------------------------------------- the whole market at once

/** What a table of everything needs of one asset, worked out in one place. A share "0.031" is +3.1 %. Null: we can't know it. */
export interface Figures {
  /** In 24 hours. What a screen shows as the day comes from `dayIn` (`base/day.ts`). */
  day: Dec | null;
  sinceClose?: SinceClose;
  week: Dec | null;
  month: Dec | null;
  quarter: Dec | null; // 90 days
  /** Half of its last 90 days moved less than this, up or down. */
  usual: Dec | null;
  /** The move that `dayIn` gives (`base/day.ts`) against a usual day: "3.2" is three times as far. */
  times: Dec | null;
  volume: Dec | null; // 24 hours, in dollars
  interest: Dec | null;
  /** What a long of 1,000 dollars pays for one day at the rate of now. Below zero it is paid. */
  carry: Dec | null;
  /** How alike its days and Bitcoin's are, from "-1" to "1". */
  like: Dec | null;
  /** Since when it trades here. */
  listed: Time | null;
  /** The highest it ever was here, and how far below that it stands. */
  top: { at: Time; price: Dec; below: Dec } | null;
  /** Its lowest and highest close of the last 30 days. */
  /** The lowest and the highest close of the last 30 days, not what it touched for a moment. */
  range: { low: Dec; high: Dec } | null;
  leverage: number | null;
  /** It trades enough, at a price that can be trusted, to count in `groups`. */
  counts: boolean;
}
export interface GroupDay {
  group: Market['group'] | 'all';
  count: number;
  rose: number;
  fell: number;
  /** Half of them did better than this. */ middle: Dec | null;
  volume: Dec;
}
export interface Board {
  rows: Readonly<Record<string, Figures>>;
  /** The days before this one aren't in it: nobody can say yet what is usual. Absent once they are. */
  without?: 'reading' | 'unread';
  groups: readonly GroupDay[];
}
export type Back = '1D' | '1W' | '1M' | '3M';
/**
 * One moment on the way of a price. `t` runs from 0 to 1, which is now; `v` is how far the price had moved since the start, for drawing only.
 * The others stand in the price itself, as they were traded, and are absent wherever nobody knows them: then nothing is drawn or said of it.
 */
export interface PathPoint {
  t: number;
  v: number;
  /** Nobody knows the way from the point before to this one: draw it dim, never as a jump. */
  gap?: true;
  /** The moment itself, and the last price before it. */
  at?: Time;
  p?: number;
  /** The highest and the lowest price since the point before. */
  h?: number;
  l?: number;
  /** What was traded since the point before, in its own unit, as in a candle. */
  n?: number;
}
/** How far each asset had moved since the start of `back`, by its id. One answer brings all of them: a list must not ask for candles once for each line. */
export type Paths = Readonly<Record<string, readonly PathPoint[]>>;

/** What is usual for one asset, from its own days: 8 of 10 stretches ended between `low` and `high`. */
export interface Usual {
  days: number;
  low: Dec;
  high: Dec;
  count: number;
}
export interface Facts {
  usual: readonly Usual[]; // a day, a week, a month
  /** The day of the past year on which its price went farthest up, and down, from the close before (`farthestDays` in `base/worst-day.ts`). */
  best: { at: Time; change: Dec } | null;
  worst: { at: Time; change: Dec } | null;
  /** What moves most like it, and what moves most against it. "0.84" is very alike. */
  alike: readonly { asset: Asset; like: Dec }[];
  against: readonly { asset: Asset; like: Dec }[];
}
/** What one asset did for this person, in dollars: the trades that are over, fees and funding inside, and in `sold` what came of the coins they sold, with the fees of buying and selling them and of no coin still held. What is open says itself what it stands at. */
export interface Did {
  closed: Dec;
  sold?: Dec;
  trades: number;
  won: number;
  best: Dec | null;
  worst: Dec | null;
  /** It couldn't be read. `trades`: one that is over began before what we read, so what closed is without it. `coins`: what the ones they sold had cost isn't known, so `sold` is left out. */ unread?: readonly (
    'trades' | 'coins'
  )[];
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
 * `saving`: our service hasn't answered yet, so it may not watch at this price: never show it as one that does. `leaving`: the same while it is taken
 * away, so it can still ring. `unsure`: no answer came, and nobody knows yet which it is, with `why`.
 * `rang`: it did its work once. `paused`: by hand. `stopped`: we paused it because it rang too often. `ended`: its last day passed.
 */
export type AlertState = 'watching' | 'blind' | 'rang' | 'paused' | 'stopped' | 'ended' | 'saving' | 'leaving' | 'unsure';
/**
 * What an alert follows when it isn't one price: a study of the chart, a line somebody drew, funding, open interest or the move of a day. `says` is the
 * condition in words, "RSI 14 below 30", as the phone shows it.
 */
export interface Follows {
  watch: Watch;
  says: string;
}
export interface Alert {
  id: string;
  market: MarketId;
  /** With `on`: the price when it was set. */
  price: Dec;
  on?: Follows;
  /** `up`: rings when the price rises to it. `down`: when it falls to it. */
  way: 'up' | 'down';
  /** The person's own words, shown when it rings. */
  note: string | null;
  /** False: rings once. True: every time the price crosses it again. */
  again: boolean;
  until: Time | null;
  state: AlertState;
  /** It is being made and stands in no list of ours yet, so it can't be moved or taken away before its answer. */
  fresh?: true;
  why: string | null;
  /** The last time it rang, and the price it saw then. */
  rang: { at: Time; price: Dec } | null;
}
/** The way follows from the price now: above it is `up`. */
export interface AlertAsk {
  market: MarketId;
  /** With `on` it counts for nothing: any price will do. */
  price: Dec;
  on?: Follows;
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
/** What the price did after an alert rang. Null: that moment hasn't come yet. */
export interface After {
  hour: Dec | null;
  day: Dec | null;
  now: Dec;
  /** For drawing: from the ring to now, as shares. */ path: readonly { t: Time; v: number }[];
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
  about: 'alert' | 'order' | 'money' | 'security' | 'support' | 'news';
  title: string;
  words: string;
  market: MarketId | null;
  /** The letter to Support that it is about, one of `person.letters`. */
  letter?: string;
  /** The answer about a trader that it is about, for the room "Follow a trader". */
  look?: string;
  /** The idea at work that it is about, by its number: its page in the lab. */
  idea?: string;
  /** The copied trader that it is about, by the number of the copy, for the same room. */
  copy?: string;
  /** The later room that it is about, as in its address after `/my/`: "card" for a payment that waits for their yes. */
  place?: string;
  /** What closed, and what the whole trade earned, fees and funding included: "BTC stopped −$78.63". The result is `Trade.result`. Absent while it isn't known. */
  closed?: { by: 'stop' | 'target' | 'liquidation'; result: Dec };
  /**
   * An order that closed something. `net` is what it made with its own fees paid; what the whole trade made says its order in `Plug.records`. `open` is
   * what was left of the trade after it, and `said` the part of `words` that stands before all this.
   */
  closes?: { side: 'buy' | 'sell'; size: Dec; net: Dec; open: Dec; said: string };
  /** The order it tells of, fill by fill, the first one first. `left` is what was open right after that fill. Absent: only its sum is known. */
  fills?: readonly { id: string; at: Time; size: Dec; price: Dec; left: Dec | null }[];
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
  /** All of it at once, for a table and for "what goes on today". Worked out every few seconds. */
  board?: Live<Board>;
  paths?(back: Back): Live<Paths>;
  facts?(id: string): Live<Facts>;
  /** Null: they never traded it. */
  did?(id: string): Live<Did | null>;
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
    /** The alert as it was saved, never as it was asked: until then the list has it as `saving`. Without an answer the engine reads the list again before it says anything. */
    make(ask: AlertAsk): Promise<Alert | Refused>;
    /** Another price turns on one that rang. The list has it at once, as `saving`. A second change before the answer goes after the first. */
    change(id: string, what: Partial<Omit<AlertAsk, 'market'>>): Promise<Alert | Refused>;
    pause(id: string, paused: boolean): Promise<Done>;
    remove(id: string): Promise<Done>;
    /** When it would have rung in that time, had it stood there. Cheap: ask while the line is dragged. Null: no past to look at. */
    would?(ask: AlertAsk): { days: number; at: readonly Time[] } | null;
    after?(id: string): Live<After>;
    ways: Live<readonly Way[]>;
    /** Goes on reading what rings also while this page is hidden, until the answer is called. Only for a page that makes it heard. */
    listens?(): () => void;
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
