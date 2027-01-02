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
import type { BigDates } from './plug/big-dates.ts';
import type { CopyPart } from './plug/copy.ts';
import type { FollowPart } from './plug/follow.ts';
import type { LabPart } from './plug/lab.ts';
import type { ReplayPart } from './plug/replay.ts';
import type { Deal } from './plug/deal.ts';
import type { Done, MarketsPart } from './plug/markets.ts';
import type { Drawn, Money, Sums, Where } from './plug/money.ts';
import type { PersonHere } from './plug/person.ts';
import type { Protected } from './plug/protected.ts';
import type { Reading } from './plug/reading.ts';
import type { Rest, Story } from './plug/rest.ts';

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
  /** Whether its home market gives prices now, by published hours; this market itself trades on. `opens` null: it isn't published. Absent: the hours aren't known. */
  home?: { open: boolean; opens: Time | null };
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

/** `move` "0.0065" is +0.65 % since the close at `at`. */
export interface SinceClose {
  at: Time;
  move: Dec;
}
export interface Quote {
  mark: Dec;
  last: Dec | null;
  /** The trades of this market stand still since then, while its mark and its book may move: `last` is of that moment. Absent: they come in. */
  tradesOf?: Time;
  index: Dec | null;
  bid: Dec | null;
  ask: Dec | null;
  /** "0.0170" is +1.70 %. */
  change24h: Dec | null;
  /** A share listed in the US: what it did since New York closed at `at`. Left out for all else, and while the price then isn't known. Read it with `dayOf` (`base/day.ts`). */
  sinceClose?: SinceClose;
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
  /** Optional whole-size book costs in basis points by quote size. Null for a side without enough depth. */
  slippageBps?: Readonly<Record<Dec, { buy: Dec | null; sell: Dec | null }>>;
  bids: readonly Level[];
  asks: readonly Level[];
  /**
   * When the exchange last sent the whole book. The best prices are always the ones of now; until the next whole book comes, the depth
   * behind them keeps its last shape. More than two seconds ago: say so in the head. Absent: it is as old as the value itself.
   */
  seen?: Time;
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
export interface InterestSince {
  /** What it really counts from: later than asked for where nothing older was noted. */
  from: Time;
  /** "0.0125": 1.25% more contracts than then. */
  change: Dec;
  /** The mark price then. */
  mark: Dec;
}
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

export interface WalletShut {
  readonly words: string;
  /** `ours`: it opens the wallet we made. Left out: a card with every way on. */
  readonly other: { readonly words: string; readonly ours?: true; start(): Promise<void> };
}
export interface Who {
  /** A visitor sees the whole market and may try everything in practice. Only what is private needs a sign-in. */
  as: 'visitor' | 'person';
  name: string | null;
  /** Why this person can't trade right now, in plain words; null when they can. */
  blocked: string | null;
  /** Somebody was signed in here, and a freeze of that account ended it. Whose it was isn't said: anybody may hold this device now. */
  ended?: 'freeze';
  /** Nobody knows yet which wallet is theirs, so nothing can be signed. */
  noWalletYet?: true;
  /**
   * The one step that gets them going again: start the session, change the network, connect the wallet. `wallet`: until it is done, nothing of theirs can be
   * read or sent. `allows`: it lets this browser trade, which our service refuses while the account is frozen. `shut`: the wallet they chose is
   * closed, hasn't answered or was never connected for trading. Its words stand where the balance would, with this step and the other way on beside them.
   */
  next?: { words: string; wallet?: true; allows?: true; waits?: string; start(): Promise<void>; shut?: WalletShut };
}

export interface Account {
  /** Whether the person ever placed an order here, excluding orders inherited with a copy. */
  hasPlacedOrder?: boolean;
  /** Null: the exchange doesn't say what the account is worth. What it says of a part of it never stands here. */
  equity: Dec | null;
  /** What a new trade may use. Null: the exchange says too little to know it. For one market, ask `freeIn` (`base/free-in.ts`). */
  free: Dec | null;
  /** The same for a trade with margin of its own, where the exchange lets it use less. */
  freeIsolated?: Dec | null;
  /** The same in a list of markets beside the exchange's own. A list that is missing isn't known. Not there: `free` holds in all of them. */
  freeOn?: readonly { dex: string; free: Dec | null }[];
  /** Markets where a new trade may use this much less than those say, or more where it is below zero. Null: it isn't known there. `side`: only on that side. */
  heldAt?: readonly { symbol: MarketId; heldMore: Dec | null; side?: 'buy' | 'sell' }[];
  /** What may leave today. */
  withdrawable: Dec;
  marginUsed: Dec;
  /** Of all open trades, in dollars. Null: one of them counts in another dollar coin, and at what rate isn't known. */
  openProfit: Dec | null;
  /**
   * Everything the person owns: this account, plus coins and dollars that lie elsewhere, and every other wallet of theirs (`money.elsewhere`). It is the
   * same whichever of them is open. While a copied account stands, it is that account alone. Not there
   * while a place hasn't answered or doesn't any more: `seen.account` then has the last one from before, with its time.
   */
  everything?: Dec;
  /** Only in `seen.account`: a place is missing in `everything`, so it is less than they have, or had then where it is from before. */
  part?: true;
  /**
   * The same without their other wallets: the sum of `holdings`, without those that are `aside`. What somebody trades with is measured against this one
   * (`hereOf`). Left out: they have no other wallet, and `everything` is it.
   */
  here?: Dec;
  /** From outside and not yet here, or gone to somebody and not yet there: counted in no other figure here. Between own places it is in `everything`. */
  moving?: { in: Dec; out: Dec };
  /** The exchange didn't say it; the field then holds no answer. */
  unread?: readonly 'withdrawable'[];
  /** All that lies in the trading account, its coins too: the same figure as `money.places` has for trading. Null until it is known; not there where nobody counts it. */
  inTrading?: Dec | null;
  /** Some of it is borrowed or lent out there, or nobody has said that none is: then `equity` isn't what is theirs, and only `inTrading` is. */
  lends?: true;
  /** Only where the exchange keeps the dollars that buy coins apart from those behind futures, which `equity` and `free` count: how many there are, and how many can buy. */
  forCoins?: { all: Dec; free: Dec };
  /** The dollars that a coin can be bought with now, the same figure a purchase is judged by. Not there: the balances aren't read. */
  buysCoins?: Dec;
  /** Signed dollars backing futures elsewhere. Included in inTrading, never in the main account's available money. */
  separateDollars?: Dec;
  /**
   * Only where each list of markets has money of its own: `equity`, `free` and `marginUsed` of all of them together, in dollars, for what is said of the
   * whole account (`wholeOf` in `base/aside.ts`). Those three themselves are of the exchange's own list alone. Null: one of them isn't known. `lists`: each
   * for itself, by its name, the exchange's own as ''. `rate`: what one of the coin that list counts in was worth in it, so that what is said of a trade there
   * can be brought into the same dollars. Null: not known.
   */
  together?: Short & { lists: readonly (Short & { list: string; rate: Dec | null })[] };
  /**
   * Only where one balance stands behind every list: what one of each other dollar coin that a market there counts in is worth, by the coin's name. Null: not
   * known. Ask `coinRate` (`base/aside.ts`), which knows both kinds of account.
   */
  rates?: Readonly<Record<string, Dec | null>>;
  /**
   * The margin of each trade in the cents Money writes for it, by market. Not there for a trade whose margin the account no longer covers:
   * `Position.margin` is the exact figure, and what a form works with.
   */
  behind?: Readonly<Record<MarketId, Dec>>;
}

export type Side = 'long' | 'short';

/** How far a stop follows behind the best price its trade has seen: "2" percent, or "150" in the market's price. It never goes back. */
export interface Trail {
  by: 'percent' | 'price';
  away: Dec;
}
/** The stop or the target on an open position. Of several it is the one the price meets first, and the figures count each for what it closes. */
export interface Exit {
  orderId: string;
  /** Where it goes off now. With `trail` the exchange moves it. */
  trigger: Dec;
  trail?: Trail;
  /** What the whole trade makes or loses if it fires, fees included. Null too when a part of the position would stay open (`covers`). */
  result: Dec | null;
  /** What it closes of what is still open makes or loses there, counted as `Position.profit` is: what already closed isn't in it. */
  open: Dec | null;
  /** Only once a part was closed: what is left makes or loses there by itself, from its entry, the fee of leaving paid. What was paid before stays out: the stop
   * doesn't change it. The one figure for "what does it still cost me", the same as `Preview.restIfStop` and `restIfTarget`. */
  rest?: Dec;
  /** From the price of now to there: what it still gains or loses, the fee of leaving paid. The figure for what lies ahead, where `result` counts from the entry. */
  ahead?: Dec;
  /** Only when it closes a part: "0.4" is 40 % of the position. "0": the liquidation comes before it, so it closes nothing. */
  covers?: Dec;
  /** They would close all of it, and not every one can be counted on. `limit`: it is a limit order, which a fast move can jump over. `end`: nobody knows whether the liquidation comes first.
   * `server`: our server holds it, and sends it to the exchange once the price comes. */
  unsure?: 'limit' | 'end' | 'server';
  /** Only beside `covers`: how much of the position none of them closes, in the coin and to the last digit. What a screen says of both comes from `base/cover.ts`. */
  bare?: Dec;
}
/**
 * Every stop and target that belongs to a position, also the ones that don't protect it yet. Only `armed` protects.
 * `waiting`: until its entry fills. `asked`: sent, no answer yet. `lost`: it should stand at the exchange and doesn't.
 */
export interface Guard {
  orderId: string;
  kind: 'stop' | 'target';
  trigger: Dec;
  /** It follows the price, and `trigger` is where it stands now. */
  trail?: Trail;
  limit?: Dec;
  /** How much of the position it covers, in base. */
  covers: Dec;
  state: 'armed' | 'waiting' | 'asked' | 'lost';
  rests: 'exchange' | 'ours';
}
/**
 * A stop or a target whose price came and whose order the exchange still works on: a part of it filled, or nothing yet, and the rest takes whatever the book gives. It
 * guarantees no price any more, and it is gone here once the rest filled, expired or was cancelled.
 */
export interface Fired {
  /** Where it stood. Null: several fired, at different prices. */
  trigger: Dec | null;
  /** What it closed so far and what it still tries to close, in base. */
  done: Dec | null;
  left: Dec;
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
  /** `profit` as it is written: in the cents that come to `account.openProfit` over all trades. What is worked out from it takes `profit`. */
  cents?: Dec;
  share: Dec | null;
  margin: Dec;
  /** The coin that all its amounts count in, where that isn't USDC: a list of markets can take another dollar. Null: nobody could read which. */
  dollar?: string | null;
  leverage: Dec;
  marginMode: 'cross' | 'isolated';
  liquidation: Dec | null;
  /** Only true when the engine ruled out liquidation at this size: no price takes it, all else staying as it is. Null price alone means unknown. */
  noLiquidation?: boolean;
  /** A price that covers entry and exit fees, funding and all prior fills. Null when the trade is ahead at any price. */
  breakEven?: Dec | null;
  /** How far the price is from liquidation: "0.099" is 9.9 %. */
  room: Dec | null;
  stop: Exit | null;
  target: Exit | null;
  /** Its stop fired and still has a part to go. Then nobody may say "no stop" either: `base/fired.ts` has the words. */
  fired?: Fired;
  /** The same of its take profit. Then nobody may say "no take profit". Others may still wait, and `target` is the next of them. */
  targetFired?: Fired;
  guards?: readonly Guard[];
  /** `unknown`: the guards couldn't be read. `old`: from an earlier read. Only `known` may say "no stop". */
  guardsRead: 'known' | 'old' | 'unknown';
  /** `unknown` only because a list is on its way, as after an order that just left from here: nothing failed, so nobody says it did. */
  guardsCome?: true;
  /** The whole trade so far: paid in fees and funding (below zero is received), and `taken` out by closing a part. */
  paid: { fees: Dec; funding: Dec } | null;
  taken?: Dec;
  /**
   * What holding it costs, as money and time instead of a rate; below zero is paid. `amount` at `next` is what the next funding does,
   * and `day` is 24 hours of it, both at this size and this moment's rate. Null: this market has no funding, or its rate isn't known.
   */
  carry?: { next: Time; amount: Dec; day: Dec } | null;
  openedAt: Time | null;
  /** The order that opened it was sent from here. Absent: it wasn't, as with one that came along with a copied account, or nobody can tell. */
  sentHere?: true;
  /** What it did in the last 24 hours, fees and funding included, and only since it was opened. Null: the price of then isn't known. */
  day?: Dec | null;
  /** What couldn't be read. A null there is no answer: never "can't be liquidated", never "cost nothing". For stops see `guardsRead`. */
  unread?: readonly ('liquidation' | 'paid')[];
}
export interface Order {
  /** A forced close identified by the venue alone, or also by a client order id. */
  liquidation?: 'venue' | 'client';
  id: string;
  /** The exchange's own order reference, where it differs from `id`. */
  venueId?: string;
  market: MarketId;
  side: 'buy' | 'sell';
  kind: 'limit' | 'market' | 'stop' | 'target';
  size: Dec;
  /** What it was sent with, where the exchange made it smaller since: it only closes, and less was open than it was sent for. */
  sent?: Dec;
  /** A closing order can be reduced without trading. Until its trades are known, only the rest is certain. */
  filled: Dec | { remaining: Dec };
  price: Dec | null;
  trigger: Dec | null;
  trail?: Trail;
  closesOnly: boolean;
  /** The coin its price counts in, where that isn't USDC, as `Position.dollar` says it. Null: nobody could read which. */
  dollar?: string | null;
  at: Time;
  /** We don't know when it was placed; `at` is when it was read. */
  undated?: true;
  /** An entry that waits for a price looks like a stop and is the opposite: never draw it as protection. */
  role?: 'entry' | 'stop' | 'target';
  /** The order this one waits for. */
  waitsFor?: string;
  /** For an entry that waits for its price: the stop and the target that are set the moment any part of it fills. Null: it has none. Absent: not read. */
  stop?: Dec | null;
  target?: Dec | null;
}
/** An order that is over, and why. */
export interface Past {
  order: Order;
  ended: 'filled' | 'cancelled' | 'refused' | 'expired' | 'failed';
  /** Original reason for the record, and its wording for the desk where known. */
  words: string;
  why?: string;
  /** When it was placed. */
  at: Time;
  /** When it filled, was refused or ran out. Left out where the exchange doesn't say. */
  endedAt?: Time;
}
export interface Fill {
  id: string;
  market: MarketId;
  side: 'buy' | 'sell';
  size: Dec;
  price: Dec;
  /** In dollars, also where the exchange took it in the coin. Null: it has no price here. */
  fee: Dec | null;
  liquidation?: true;
  /** Signed change to collateral on top of what the price made. */
  settlementAdjustment?: Dec;
  /** What this fill realised by price alone, when it closed something. */
  profit: Dec | null;
  /** The same after this fill's own fee: what a review of a part promised as `earns`. */
  brings?: Dec | null;
  at: Time;
}
/** Kept for one trading account from the moment money leaves it: what an order of theirs usually came to until then (`base/smaller-next.ts`). */
export interface UsualKept {
  readonly asset: string;
  /** Money that moved after this counts. */
  readonly since: Time;
  /** Null: they answered at `since`, and what left before that says nothing any more. */
  readonly usual: Dec | null;
  /** How often a larger size than the suggested one went out. */
  readonly larger: number;
}
/**
 * One order, told from the exchange's own lists and never from the page that sent it: a receipt, a line in a list, a page that was loaded again and
 * another device all say the same. One without an answer is in `holds`, and what became of it in `told`.
 */
export interface OrderRecord {
  /** Its own id at the exchange: one of `Outcome.orders`. */
  id: string;
  market: MarketId;
  side: 'buy' | 'sell';
  /** What was asked for, and when. Absent, like `state`: the exchange doesn't list it any more, or not yet, so only what filled is known. */
  asked?: Pick<Order, 'kind' | 'size' | 'price' | 'trigger' | 'closesOnly' | 'at'>;
  /** The size the exchange cut it to, without a trade: it only closes, and less was open than was asked for. Absent: it wasn't cut. */
  cutTo?: Dec;
  /** What the venue still has open on a reduced order, independent of the trades listed. */
  remaining?: Dec;
  /** `waits`: it still rests there, also with a part of it filled. The others are over, and `size` says how much of it went through. */
  state?: 'waits' | Past['ended'];
  /** Why the exchange ended it before all of it filled, in a few plain words. Absent: it doesn't say. */
  why?: string;
  /** What it did to the trade. `bought` and `sold`: a coin, which opens and closes nothing. Null: nothing of it filled. */
  did: 'opened' | 'added' | 'made smaller' | 'closed' | 'turned' | 'bought' | 'sold' | null;
  /** What filled of it, and at what price on average. */
  size: Dec;
  price: Dec | null;
  /** When the first part of it filled, and the last. Of one that filled nothing: when it was asked for. */
  from: Time;
  at: Time;
  /** Its parts, as `Fill.id` and `Line.id` name them. */
  fills: readonly string[];
  fee: { amount: Dec; asset: string };
  /** A coin: what arrived for it, a fee in the same asset paid. */
  arrives?: { amount: Dec; asset: string };
  /** What it made by closing, its own fees paid. Null: it closed nothing. */
  brings: Dec | null;
  /**
   * What the whole trade made that it ended, the same figure as `Trade.result`: every fee, funding and what closed before included. Null: it ended
   * none, or nobody can say. Absent: it is still being read, so `brings` alone is no answer yet.
   */
  whole?: Dec | null;
}
/** One whole trade from opening to closing, however many fills it took. */
/**
 * The same dollars in the same minute, elsewhere: what he opened, beside what each of the busiest markets has made of the same money
 * since. Moves of the price alone, on both sides, so that they compare. Absent for what was opened before anybody wrote those prices down.
 */
export interface Beside {
  /** The fill it began with. */
  id: string;
  market: MarketId;
  side: Side;
  at: Time;
  value: Dec;
  /** The best first, and his own among them. */
  rows: readonly { market: MarketId; then: Dec; mark: Dec; move: Dec; gain: Dec }[];
  /** How many of them did worse than his. */
  better: number;
}
export interface Trade {
  id: string;
  market: MarketId;
  side: Side;
  /** The largest it was. */
  size: Dec;
  /** Sum of all increases to the position, present only when it exceeds the peak size. */
  traded?: Dec;
  entry: Dec;
  exit: Dec;
  openedAt: Time;
  closedAt: Time;
  /** Which fill ended it, where the exchange lists the fills. */
  closingFillId?: string;
  /** What it earned, fees and funding included. The only answer to that question anywhere in the product. */
  result: Dec;
  /** Already included in result, each negative when paid. Absent when the source has only the net amount. */
  costs?: { fees: Dec; funding: Dec };
  /** `unknown`: the exchange no longer lists the order that ended it, so nobody can say whether that was a stop. */
  ended: 'by hand' | 'stop' | 'target' | 'liquidation' | 'unknown';
  /** What its own stop said it could cost. Null: it ended without a stop. Absent: not known, as on a public account. */
  said?: SaidAndWas | null;
}
/**
 * Said and was. `amount` is what the whole trade would have made or lost at its last stop, fees included: the same figure the screens
 * showed when that stop was set or the size last changed. What it did make is `Trade.result`, and exactly
 *   result = amount + price + slippage + funding + fees
 * Every part carries its sign: below zero it took money, above zero it saved or brought some.
 */
export interface SaidAndWas {
  stop: Dec;
  amount: Dec;
  /** It left somewhere else than at its stop: at the target, by hand, by liquidation. Zero when the stop closed it. */
  price: Dec;
  /** It got another price than the one that set it off (the stop, the target, the best price in the book). */
  slippage: Dec;
  /** Funding since then. */
  funding: Dec;
  /** Leaving at another price costs another fee. */
  fees: Dec;
}
/** Coins the person owns, wherever they lie. */
export interface Holding {
  asset: string;
  name: string | null;
  amount: Dec;
  price: Dec | null;
  value: Dec | null;
  /**
   * `value` as it is written: whole cents that come to the place's and to the total's (`inCents` in `base/total.ts`). Absent where nobody shared
   * them out: a value without a price, and somebody else's account.
   */
  cents?: Dec;
  /**
   * Dollars in trading only: what of those that lie there is borrowed. `amount` and `value` are less it, so that no sum takes a loan for money of theirs;
   * with it added they are what lies there (`liesThere` in `base/total.ts`). `cents`: as the place writes the loan. Absent: nothing is borrowed.
   */
  borrowed?: { amount: Dec; cents: Dec };
  /** A coin in trading only: what of it can be sold now, without what a loan or a waiting order holds. In no sum. Absent: nobody said it. */
  free?: Dec;
  change24h: Dec | null;
  /** `ideas`: with the ideas that trade by themselves. `orders`: in their wallet, on the network of its own where orders from it trade. */
  where: 'wallet' | 'trading' | 'spending' | 'savings' | 'protected' | 'ideas' | 'orders';
  /** What the coins that are there did in the last 24 hours, fees included, and only since they were bought. Null: not known. */
  day?: Dec | null;
  /** `day` to the last digit, where that one is in the whole cents that come to the sum of the day. Only for a share (`dayGainOf`), never shown as an amount. */
  dayExact?: Dec;
  /** Some of it was sold in these 24 hours. What that made isn't in `day`; the `Change` of the day counts both. */
  sold?: true;
  /** When it was bought, at what average price, what it cost with its fees, and what it gained since. Absent when some of it came another way. */
  bought?: { at: Time; price: Dec; cost: Dec; gain: Dec };
  /** Between two of the person's own places: it is theirs and counts in `everything`, and it lies at `where` as soon as it arrives. */
  onItsWay?: true;
  /** Theirs, beside a copied account that stands in trading: a copy is `everything` by itself, so this is in no sum and in no picture of it. */
  aside?: true;
}
/**
 * A coin of theirs in the trading account, with what ends it. The exchange has no stops for coins: `stop` is watched by our service, also
 * while no page is open. `target` is the sale that waits nearest above, an order like any other; its `orderId` is that order's.
 */
export interface Owned {
  market: MarketId;
  asset: string;
  /** All of it, also what a sale that waits keeps aside. */
  size: Dec;
  value: Dec | null;
  /** What one of it cost on average, the fees of buying inside. Null: some of it came another way, or that isn't known. */
  cost: Dec | null;
  /** `result` is what selling there makes or loses against what it cost. */
  stop: Exit | null;
  /** Every stop that stands, each with what it sells: `stop` is the one the price meets first. */
  guards?: readonly { price: Dec; size: Dec }[];
  target: Exit | null;
  /** `unknown`: the stops couldn't be read. Then nobody may say "no stop". */
  stopsRead: 'known' | 'old' | 'unknown';
  /** Its last stop was reached and didn't sell, and no other stands since. */
  failed?: { stop: Dec; words: string };
  /** The stops that were reached and sold, while none stands. `rest`: what is left could still be sold. */
  sold?: { orders: readonly string[]; rest: boolean };
}
export interface Event {
  id: string;
  at: Time;
  /** `withdrawal`: only what left for somebody else or another address. Between a person's own places it is a `transfer`. */
  what: 'deposit' | 'withdrawal' | 'trade' | 'stop' | 'target' | 'liquidation' | 'funding' | 'fee' | 'transfer';
  /** A few plain words: "BTC long opened". */
  words: string;
  market: MarketId | null;
  amount: Dec | null; // in quote, signed. For a `transfer`: what reached the other side. For a trade: before its fee
  /** What it did to everything somebody has, its fee inside. Null: nobody knows. Absent: this list doesn't say. */
  effect?: Dec | null;
  state: 'done' | 'on its way' | 'failed';
  /** The coin that the exchange sold to pay back their loan. Nobody pressed anything for it. */
  forLoan?: string;
  /** What the order did, all its fills together, where the exchange shows it: on a public account that is watched. The price is their average. */
  did?: { size: Dec; price: Dec; value: Dec; fee: Dec | null };
}
/** `trading`: the dollars in the trading account with what its trades make, the way the exchange records it. `place`: the coins that lie there too, so that buying one is no loss. */
export type Counted = 'trading' | 'place' | 'everything';
export type Range = '1D' | '1W' | '1M' | '3M' | '1Y' | 'ALL';
export interface Point {
  t: Time;
  v: number; // for drawing only
  /** Some prices since the point before are missing, so nobody knows the way from there to here. Leave it open: a line across would be a guess. */
  gap?: true;
  /** Both ends of the way to here are recorded and nothing between them: draw the line, and never say what it was worth on the way. */
  thin?: true;
}
/** One coin in one of the person's places. */
export interface CoinChange {
  asset: string;
  where: Where;
  /** By its price, and by buying and selling it, the fees of that inside. In whole cents. */
  made: Dec;
  /** The same to the last digit, for how far the coin came: that of all its places together, of their `had` together. Never shown as an amount. */
  exact: Dec;
  /** What was in it: its worth at the start, with what was put in since. A coin that came from another of their places counts where it was before. */
  had: Dec;
}
/** Why the account is worth more or less than at the start of the range. The parts carry their sign (fees and withdrawals are negative) and add up to `to - from`. */
export interface Change {
  from: Dec;
  to: Dec;
  deposits: Dec;
  withdrawals: Dec;
  /** To and from their own sub-accounts and vaults, and to their own main key, which `from` and `to` don't count: neither lost nor sent to somebody. Left out: nothing. */
  apart?: Dec;
  trading: Dec;
  coins: Dec;
  funding: Dec;
  fees: Dec;
  /**
   * What each coin did, in whole cents: `coins` with that part of `fees` that buying and selling them cost. The sum of `trading`, `coins`, `funding` and
   * `fees` in cents, less all of these, is what the trades and the other costs made: so the lines under a sum always come to it. Left out: nobody can
   * tell it coin by coin.
   */
  by?: readonly CoinChange[];
  /** What a reader has to know about this split, in one short sentence. */
  note?: string;
  /**
   * A trade of theirs in the last 24 hours came before `from`: the account is so new that nothing older is read. The trade is in none of these figures,
   * so nobody may show them as what that time made. `true`: the exchange’s record can still catch up. Then it stays so, and what is known may be
   * shown with the time it is counted from. Left out: they hold every trade.
   */
  misses?: true | Missed;
}
/** What a change is counted from when the exchange's record of a new account begins only after a trade. */
export interface Missed {
  /** When the figures really begin. Null: nobody knows, so none of them may be shown. */
  from: Time | null;
  /** When their first trade was, where that one trade is all that is missing. Null: more is, or only a part of it. */
  trade: Time | null;
}

/**
 * How long the account would have lasted, now and with the draft: run through the real days after each of the last `of` days, it is the
 * day by which half of those runs had lost a tenth of the money to liquidations. `over`: fewer than half had. Null: nothing is open.
 */
export interface Lasts {
  now: { days: number; over: boolean } | null;
  after: { days: number; over: boolean } | null;
  of: number;
}

/** What could hurt this person, worst first. Arithmetic only, no guess. `fix` is one step away from its review. */
export interface Danger {
  /** `stop fired`: a part of it is still being sold, and nothing one presses makes that surer. `weekend`: its price from outside pauses. `away`: something of yours works only while a page is open. `bill`: an upcoming bill no longer has enough cash left to pay it. */
  kind:
    | 'no stop'
    | 'stop fired'
    | 'near liquidation'
    | 'late stop'
    | 'stop'
    | 'slip'
    | 'one way'
    | 'closed market'
    | 'funding'
    | 'crash'
    | 'weekend'
    | 'away'
    | 'bill';
  market: MarketId | null;
  words: string;
  /** What it costs in the case that `when` names. No ceiling: a price can go farther. `words` say this same figure, so a screen shows one of the two. */
  cost: Dec | null;
  /** What is wrong, short, for a list: "BNB has no stop". Of a trade that a stop covers in part it says the part that is open: "NEAR: 120 of 500 has no stop". */
  title?: string;
  /** Goes on after `cost`, and never without it: "if it falls 50%", "a day at this rate". */
  when?: string;
  /** How far the price goes in that case: "-0.5" is a fall by half. Of `crash` and `one way` it is every price. Left out: `cost` hangs on no price, or it is there already. */
  move?: Dec;
  /** `near liquidation`: how far the price still has to go, "0.091" is 9.1 %. There is a stop before it: without one the danger is `no stop`. */
  far?: Dec;
  /** `weekend`: when its price from outside comes back. Left out: nobody says. */
  until?: Time;
  fix: Draft | null;
  /** Not there yet: the trade in the ticket would bring it. */
  draft?: true;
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

/**
 * What this account tells in the first ten seconds, one exact sentence each, the most pressing first, without advice.
 * `liquidation`: how far the nearest one is, and what a usual day does to it, from its open to its worst point (`Fit.usualDay` goes
 * from close to close). `stops`: which positions have none. `costs`: what
 * fees and funding took in the last 30 days. `earned`: by market. An account without positions says what it `holds` and what
 * `waits`; one with nothing says so (`empty`).
 */
export interface Glance {
  id: 'liquidation' | 'stops' | 'costs' | 'earned' | 'holds' | 'waits' | 'empty';
  /** `reading`: true for the time it names, and it may reach further back in a moment. `unknown`: `words` say what isn't known. */
  state: 'known' | 'reading' | 'unknown';
  words: string;
  /** The market it is about: a press may open it. */
  market: MarketId | null;
  /** The numbers inside the sentence, and for `earned` every market's own. A `share` "0.12" is 12 %. Signed. */
  figures: readonly { name: string; amount: Dec; in: 'USDC' | 'share' | 'days'; market?: MarketId }[];
}

/** What became of the address somebody pasted, also when it came with the link (`?watch=0x…`). Null: nobody looks. */
export interface Looking {
  state: 'opening' | 'open' | 'refused';
  /** For a borrowed account without an address it is a name of this one reading, never to be shown (`Plug.borrowed`). */
  address: string;
  /** Why not, and what to do instead; or something to know about the account that opened. */
  words: string | null;
}

/** A public account anybody may look at. `name` is ours and says what is to see there. */
export interface Example {
  address: string;
  name: string;
  /** Everything it is worth, in USDC, and how many positions are open, at the moment it was picked. */
  worth?: Dec;
  positions?: number;
}

// ---------------------------------------------------------------- doing something

/**
 * How big: in the coin, in dollars, by the most this trade may lose at its stop, fees included, or as a share of the most that fits now:
 * "1" is Max. The most leaves room for the fee and for the worst price the order may get, and is never so big that liquidation comes
 * before the stop, so it is never refused for its size. Its preview says what that is in dollars (`value`) and in the coin (`size`).
 * A risk is counted from the worst price the order may get in at, so that no fill loses more at the stop than was said.
 */
export type Size = { in: 'base'; amount: Dec } | { in: 'quote'; amount: Dec } | { in: 'risk'; amount: Dec } | { in: 'free'; amount: Dec };

/** One of several targets: its price, and how much of the trade it closes there: "0.5" is half. */
export interface Aim {
  at: Dec;
  share: Dec;
}

/** What a person is about to do. A new trade always says something about its stop: a price, or 'none' in so many words. */
export type Draft = /** `wait`: the waiting order it carries out. Once it went out, that one is over. */ { wait?: string } & (
  | {
      do: 'open';
      spread?: SpreadTerms;
      market: MarketId;
      side: Side;
      size: Size;
      kind: 'market' | 'limit';
      /** For a limit. On a market order: the worst price it may get, where that has to be nearer than the usual bound (`slip`). */
      price?: Dec;
      leverage?: Dec;
      /**
       * Whether it shares the account's margin or stands on its own. Set before the order goes, together with `leverage`, and only while nothing is
       * open in this market. A new trade that names neither goes at the ones on the ticket (`usualTerms`), and what adds to an open trade at the ones it has.
       */
      marginMode?: 'cross' | 'isolated';
      stop: Dec | 'none';
      /** The stop follows the price this far behind it. `stop` is then where it begins, which the engine works out again itself. */
      trail?: Trail;
      target: Dec | 'none';
      /**
       * Several targets, or one for a part of the trade. Together they close no more than all of it, and what is left waits for the stop. With them `target` is
       * the one the price meets first. Only where `Plug.manyTargets` says so. A market order never fills them all at once: each is an order of its own.
       */
      targets?: readonly Aim[];
      /**
       * Only counts when it adds to a position that has a stop, and brings none of its own: whether the added part gets that stop too, signed
       * together with the order. `as meant`: yes where the old stop is for all of the position, no where it is for a part. Absent: nobody asks,
       * and the order goes as it is written. `Preview.cover` says what comes of it.
       */
      cover?: 'as meant' | 'yes' | 'no';
      /** Waits until the market gets there. */
      when?: Dec;
      /**
       * `rests` when absent. `maker only` is "post only": for a limit, and refused when it would trade at once. Where `mode` is `test`
       * or `practice` the engine doesn't offer `now or never` and `until` yet: it refuses them in words, so a screen leaves them out there.
       */
      lasts?: 'rests' | 'now or never' | 'maker only' | { until: Time };
      closesOnly?: boolean;
      /** How far a market order may run from the best price, as a share. The person's own setting when absent. */
      slip?: Dec;
    }
  /**
   * Several resting limit orders across a price band, reviewed once and sent one after another, the one the price meets first in front. Each is
   * an order of its own with a key of its own. One that is turned down or has no answer ends the press: nothing after it leaves.
   */
  | {
      do: 'ladder';
      market: MarketId;
      side: Side;
      /** Of all its orders together. `risk`: what goes if every one of them fills and the stop fires. */
      size: Size;
      /** The two ends of the band, in either order. */
      from: Dec;
      to: Dec;
      /** How many orders: 2 to 10. */
      count: number;
      leverage?: Dec;
      /** As for one order, set once before the first order leaves. */
      marginMode?: Setting['marginMode'];
      /** `rests` when absent; `maker only` is post only, for every one of them. */
      lasts?: 'rests' | 'maker only';
      /** The same for every one of them, each signed together with its order. */
      stop: Dec | 'none';
      target: Dec | 'none';
      /** As for one order (`open`). */
      cover?: 'as meant' | 'yes' | 'no';
    }
  /**
   * `stopTo: 'entry'` is the price at which the whole trade loses nothing, its fees and funding included. `stopTo` and `targetTo` go
   * with a part that closes at the market: after a limit order nothing has closed yet.
   */
  /** `share` "0.5" is half. `F` held closes all of it and cancels that market's orders, so that no old order opens it again. */
  | {
      do: 'close';
      market: MarketId;
      share: Dec;
      kind: 'market' | 'limit';
      price?: Dec;
      /** `maker only` is post only: it waits in the book or doesn't go. For a limit alone, and `rests` when absent. */
      lasts?: 'rests' | 'maker only';
      stopTo?: 'entry' | Dec;
      targetTo?: Dec;
      orders?: 'cancel' | 'keep';
      slip?: Dec;
    }
  | { do: 'flip'; market: MarketId }
  /**
   * `share` "0.5" closes half of each matched position and leaves stops and resting orders in place. Absent or "1" closes all of each and cancels its resting orders.
   * `orders`: what waits in the other markets too, so that nothing is left that could open a trade. Only with all of each.
   */
  | { do: 'close all'; except?: readonly MarketId[]; only?: readonly MarketId[]; share?: Dec; orders?: 'cancel' }
  /** `trail`: the stop follows the price, and `stop` is where it begins, as for a new trade. `nearer`: never further away. Where a stop for this trade stands nearer to the price already, it stays, and that is said.
   * `targets`: as for a new trade, of what is open now. `of`: only this one of several moves to the new price, for as much as it closes, and the others stay. */
  | {
      do: 'protect';
      market: MarketId;
      stop: Dec | 'entry' | 'none' | 'keep';
      target: Dec | 'none' | 'keep';
      nearer?: true;
      trail?: Trail;
      targets?: readonly Aim[];
      of?: string;
    }
  /** One press for several open trades: a stop for all of each, every one judged, sent and answered by itself. None of them moves a stop further away. */
  | { do: 'protect all'; stops: readonly { market: MarketId; stop: Dec }[] }
  /**
   * "I'm leaving": what waits and could still open something is cancelled, and each trade gets the stop that it lacks. It closes nothing. Each market is judged, sent
   * and answered by itself, its stop first. `market`: the part of it in one market, which only the engine makes.
   */
  | { do: 'leave'; orders: readonly string[]; stops: readonly { market: MarketId; stop: Dec }[]; market?: MarketId }
  | { do: 'change order'; orderId: string; price?: Dec; size?: Dec }
  /**
   * Every order that waits at its price in one market, or one side of them, moved by the same step: `by` above zero is up, "0.001" of
   * `share` is 0.1 %. Stops, targets and orders that wait for a price stay where they are. `Preview.moves` holds the exact prices.
   */
  | { do: 'move orders'; market: MarketId; side?: 'buy' | 'sell'; by: { in: 'share' | 'price'; amount: Dec } }
  | { do: 'cancel'; orders: readonly string[] | 'all'; market?: MarketId }
  | { do: 'leverage'; market: MarketId; leverage: Dec; marginMode: 'cross' | 'isolated' }
  /** Money put into an open trade that has its own margin, or taken out of it. The trade itself keeps its size and its price. */
  /** `most`: of a `take`, all that can come out. `amount` is then the highest it may be, and where the limit fell since, less goes out (`Outcome.took`). */
  | { do: 'margin'; market: MarketId; change: 'add' | 'take'; amount: Dec; most?: true }
  | { do: 'withdraw'; asset: string; amount: Dec; to: string }
);

/** How a market is set for the next trade in it. */
export interface Setting {
  leverage: Dec;
  marginMode: 'cross' | 'isolated';
}
export interface Problem {
  /** The field it belongs to, so that a screen can say it there. */
  field: 'size' | 'price' | 'stop' | 'target' | 'leverage' | 'market' | 'account' | 'to' | 'most';
  words: string;
  /** What the engine calls it, to tell one from another. Never shown. */
  code?: string;
  /** `stops` means it can't be reviewed. `warns` is shown and can be accepted. */
  weight: 'stops' | 'warns';
  /** What is missing is on its way: nothing is wrong with what was typed, and nobody has to fill anything in. */
  reading?: true;
  /** The size is too big: this much, in the quote currency, fits now. One press may take it. */
  fits?: Dec;
  /**
   * What the person can allow right here. A screen offers it as a button beside the words, so it never asks for what it can't give. `waits`: what the button
   * says while it is under way, where that isn't their own wallet asking them. `ends`: another device of theirs loses its permission by it, as the words
   * beside it say. So the keyboard never comes to that button by itself: an Enter on its way to the review would agree to it unread.
   */
  next?: { words: string; waits?: string; ends?: true; start(): Promise<void> };
}
/** Each is null while the account couldn't be read: a screen then says so, and never shows zero. */
export interface Short {
  equity: Dec | null;
  free: Dec | null;
  /** All that is set aside: the margin behind open trades, and what orders that wait keep. */
  marginUsed: Dec | null;
  /** The market has money of its own behind it, and these three count that alone: the rest of the account can't be used there. */
  apart?: true;
}
/** What stands in rows instead of an order's sentence: only while `terms` is still exactly that sentence. */
export interface MarketTerms {
  terms: string;
  title: string;
  leverage: string;
}
/** What the draft would do, from what is known this moment. Cheap: ask on every key press and every move of the pointer. */
export interface Preview {
  /** For a review that already itemizes the stop outcomes. Keep any extra terms on the sealed order. */
  orderSummary?: { terms: string; title: string; rows: readonly (readonly [string, string])[]; notes: readonly string[] };
  /** `withTarget`: what `market` would be if it brought no take profit. Only a reversal writes such an order in rows. */
  riskSummary?: { full: string; brief: string; market?: MarketTerms; withTarget?: MarketTerms };
  problems: readonly Problem[];
  /**
   * Only where the market counts in another dollar coin and the amounts here were brought to dollars: at this rate. Null: it isn't known, and no amount is
   * told. What a trade of the account says is in that coin still, so whoever holds it against these amounts asks `besideReview` first.
   */
  rate?: Dec | null;
  /** What it does to the position that is there now. */
  effect?: 'opens' | 'adds' | 'shrinks' | 'closes' | 'turns';
  /** Of a coin that is sold: a loan or a waiting order holds some of it, so a share of this sale is a share of the free part only. */
  partHeld?: true;
  /** Protection the person loses with it. Say it before they confirm. */
  removes?: readonly ('stop' | 'target')[];
  /** An exit waiting for entry when cancellation was reviewed needs a new decision once it covers a trade. */
  waitingExits?: readonly string[];
  /**
   * For `move orders`: each order that moves, from its price to the new one, in the order in which they are sent. What stays where it is,
   * and why, stands in `problems`. `ifStop` is what is lost or made at the stops once all of them fill, and `ifStopNow` is the same where
   * they are now. Null: one of them has no stop, or it can't be told.
   */
  moves?: readonly { order: string; side: 'buy' | 'sell'; size: Dec; from: Dec; to: Dec }[];
  ifStopNow?: Dec | null;
  /**
   * For `ladder`: each order in the order in which they are sent, with its exact price, its size, what it is worth and the margin it keeps. Every
   * other figure is of all of them together, as if all had filled.
   */
  rungs?: readonly { price: Dec; size: Dec; value: Dec; margin: Dec | null }[];
  /** For `ladder`: the average entry once all of it has filled, weighted by size, its last digit rounded against the person. */
  average?: Dec | null;
  size: Dec | null;
  value: Dec | null;
  margin: Dec | null;
  /**
   * What own orders that already wait in this market keep more once the leverage it brings is set, which goes out before it. Below zero: less.
   * `after` counts it and `margin` doesn't. Absent: they keep what they kept, or `after` says that nobody knows.
   */
  waits?: Dec;
  /**
   * What of `margin` the exchange already keeps for own orders that wait on the other side of this market: it holds the larger side only. `after` takes
   * nothing for it. Absent: nothing, or `after` says that nobody knows.
   */
  shares?: Dec;
  /** The average price it would get in the book now, and what that costs against the best price. */
  price: Dec | null;
  slippage: Dec | null;
  /** No market order may cross this price. */
  worst: Dec | null;
  /** Only of a reversal: the worst price of the half that opens, which every figure at the new stop and target counts with. `worst` is the further of both halves. */
  worstEntry?: Dec;
  /** How far from the best price `worst` lies, as a share, and whether that is the person's own limit (`Plug.slippage`). Absent where another price holds it. */
  slip?: { at: Dec; own: boolean };
  fee: Dec | null;
  /**
   * In and out: what it costs to open exactly this size and close it again, here and now, both at the market. Null when the order book
   * isn't here yet or holds less than this size. A limit order can cost less.
   */
  inAndOut?: InAndOut | null;
  /** A breakdown of fee when both charges can be identified, in quote. */
  feeParts?: { venue: Dec; platform: Dec };
  /** Only for a coin that is bought or sold to own: what reaches the person once all of it has gone through, every fee taken off. */
  arrives?: { asset: string; amount: Dec };
  liquidation: { before: Dec | null; after: Dec | null };
  /** Only true when no price can liquidate the projected position. */
  noLiquidationAfter?: boolean;
  /**
   * Only for `margin`: what the trade holds of its own and what is free, now and after it, and the `most` that can go in or come out now.
   * `keeps`: what the exchange wants to stay in it. `after` is null until the amount fits. `safe`: no price can liquidate it as it is now.
   */
  ownMargin?: {
    asset: string;
    most: Dec;
    keeps: Dec;
    safe?: true;
    before: { margin: Dec; free: Dec };
    /** `free` is null where nothing was free before it, and nobody knows how much of what comes out fills what was short. */
    after: { margin: Dec; free: Dec | null } | null;
  };
  /** The whole position, also what was there before this order. Where its stops close only a part of it (`stops`), only that part. */
  ifStop: Dec | null;
  ifTarget: Dec | null;
  /** Only while the exchange's fee isn't known yet, for an order that opens a trade: what the move of the price alone makes there. Say "before fees" beside it. */
  bare?: { stop: Dec | null; target: Dec | null };
  /** The stop and the target that stand on the position afterwards; null inside: there is none. Null: no position is left. `ifStop` and
   * `ifTarget` are what the whole trade makes there, fees included. A limit order changes nothing here until it fills. */
  exits?: { stop: Dec | null; target: Dec | null } | null;
  /** Only with several targets, or one for a part: each with what it closes, the nearest first, and what that part alone makes there, fees paid.
   * In cents already, so that together they are the figure for all of them as it is written.
   * `ahead`: counted from the price of now, as for a trade that is open. */
  targets?: readonly { at: Dec; size: Dec; makes: Dec | null; ahead?: true }[];
  /**
   * Only for `protect`: which of the two it moves, where the exchange keeps the order and changes its price. One that isn't named here is set anew, also
   * where an old one goes for it. Every heading and every "not yet" asks this, so that none says "set" over a sentence that says "move".
   */
  shifts?: readonly ('stop' | 'target')[];
  /** The stop follows the price: `exits.stop` is where it begins. */
  trail?: Trail;
  /**
   * Only where a stop is changed: the one that stands until then for the whole position, read together with this, and what the whole trade makes there.
   * Null: there is no stop. Absent: there are several, or one for a part, and no one price says where it stood.
   */
  stood?: { stop: Dec; makes: Dec | null } | null;
  /**
   * Only when it adds to a position: how much of it the stops close once this order is in, `covers` out of `of`, in the coin. Less than `of`:
   * the rest has no stop. An order without a stop of its own then says so in `problems` too, and `ifStop` is what those `covers` make at
   * their stops, their share of the fees so far included. With a stop of its own `ifStop` is null then, and `ownIfStop` speaks for it.
   */
  stops?: { covers: Dec; of: Dec };
  /**
   * Only for a draft with `cover`, where the stop of the position leaves out what this order adds: that `stop`, the size it `adds`, and whether
   * it was for all of the position. `taken`: it goes out with the order, and every figure here counts it. Not taken, the added part has no stop:
   * `why` says what keeps it from standing there, and without `why` it is an offer. Where the stop there follows the price, `trail` says that this one
   * follows as far behind, and `stop` is where it begins; `still` says that this one stays where it is.
   */
  cover?: { stop: Dec; adds: Dec; was: 'all' | 'part'; taken: boolean; why?: string; trail?: Trail; still?: true };
  /** Only when it adds to a position or waits for its price: the stop and the target of this order alone. `exits` names the ones that are met first,
   * also older ones, and nothing yet for an order that waits. */
  ownAt?: { stop: Dec | null; target: Dec | null };
  /** Only when it adds to a position: what this order alone makes or loses at the stop, both of its fees included. */
  ownIfStop?: Dec | null;
  ownIfTarget?: Dec | null;
  /**
   * Only for a market order that opens or adds: what this order alone makes at its stop and its target if all of it fills at `price`, both of its
   * fees paid. `ifStop`, `ownIfStop` and the size of a trade by its risk count with `worst`, the most it may pay to get in: say both, because a stop close
   * by loses far less than that when the price holds.
   */
  filled?: { ifStop: Dec | null; ifTarget: Dec | null };
  /**
   * How far past the stop of this draft the exchange may still fill it, and what the same trade makes there: `ifStop`, or `ownIfStop` where the order
   * adds to a trade. When a price leaps further than that at once it may not fill at all. So no figure at a stop is the most that can be lost, and
   * no screen calls it that. Absent: the exchange doesn't say how far.
   * `forced`: that lies past the price where the exchange closes the trade by force, which is `price` then. `makes` is what goes at worst: all that stands
   * behind the trade, the same as without a stop. Null: that isn't known. `whole`: the order adds to a trade, and all of that one goes, not only what is new.
   */
  stopReach?: { price: Dec; makes: Dec | null; forced?: true; whole?: true };
  /** For `close all`: each trade it closes, how much of it, and what that brings after fees. A trade that isn't in it stays as it is. */
  closes?: readonly { market: MarketId; size: Dec; brings: Dec | null }[];
  /**
   * For `protect all`: each trade that gets its stop, the one that stood for all of it until then, and what the trade makes from the price of now to the new
   * one, the fee of leaving paid. `was` null: none did. Null there: it can't be told. A trade that isn't in it stays as it is, and `problems` says why.
   */
  guards?: readonly { market: MarketId; side: Side; stop: Dec; was: Dec | null; makes: Dec | null }[];
  /** For `leave`, and for `close all` with its orders: each waiting order that goes, as it stood when this was judged. */
  cancels?: readonly { id: string; market: MarketId; side: 'buy' | 'sell'; size: Dec; price: Dec | null }[];
  /** For a close: what it brings, after fees. `whole`: the figure the trade's own line will show, funding and what was closed before included. */
  earns?: { amount: Dec; whole: boolean };
  /** The size being exited, from entry, net of its entry fees, funding and actual exit order fee. */
  fromEntry?: Dec;
  /** When a part is closed by this, or was before: what is left makes or loses there by itself, its way out paid. The same as `Exit.rest` afterwards.
   * `earns` and this don't add up to `ifStop`: the whole trade also holds what was paid before, and what closed before. */
  restIfStop?: Dec | null;
  restIfTarget?: Dec | null;
  /** Entry fees and funding attributable to the remaining size. Only deducted from a rest figure labelled from entry. */
  carriedByRest?: Dec | null;
  /** For `protect`, and for what a close leaves open: from the price of now to there, the fee of leaving paid, the same as `Exit.ahead` afterwards. Known also
   * where nobody can read how the trade began, and then `ifStop` is null. Never say it as what the whole trade makes. */
  aheadIfStop?: Dec | null;
  aheadIfTarget?: Dec | null;
  /**
   * What this drafted order does to other open trades (shared-margin contagion) and upcoming bills over the next 45 days,
   * together with the smallest cut in whole steps that keeps them safe. Absent when no size is drafted yet.
   */
  impact?: DraftImpact;
  before: Short;
  after: Short;
}

/** An upcoming bill the person wants kept safe over the next 45 days (for example rent on the 1st). Empty until the person enters one. */
export interface Bill {
  readonly id: string;
  readonly name: string;
  readonly amount: Dec;
  /** Calendar due date in UTC milliseconds, when entered as a date. */
  readonly dueAt?: Time;
  /** Whole days until due (0..45) when `dueAt` is absent. */
  readonly dueDays: number;
  /** True when already covered outside the trading account so the order check leaves it aside. */
  readonly locked?: boolean;
}

/** What a drafted order does to other open trades and upcoming bills, and the smallest cut that keeps them safe. */
export interface DraftImpact {
  readonly status: 'safe' | 'danger' | 'unknown';
  readonly unknownReasons: readonly string[];
  readonly withdrawableBefore: Dec | null;
  readonly withdrawableAfter: Dec | null;
  /** Fresh cash outside trading (wallet / spending par dollars) that may also pay bills. */
  readonly outsideCash?: Dec | null;
  /** Safe money kept on top of the bills. Every `cumulativeNeeded` already counts it, so it is never one bill's own amount. */
  readonly reserve?: Dec | null;
  readonly tradesInDanger: readonly {
    readonly market: MarketId;
    readonly side: Side;
    readonly liqBefore: Dec | null;
    readonly liqAfter: Dec | null;
    readonly roomBefore: Dec | null;
    readonly roomAfter: Dec | null;
    readonly reasons: readonly ('liquidated_now' | 'stop_invalidated' | 'near_liquidation' | 'liquidated_in_crash' | 'unknown')[];
  }[];
  readonly billsInDanger: readonly {
    readonly id: string;
    readonly name: string;
    readonly amount: Dec;
    readonly dueDays: number;
    /** Cumulative bills due up to and including this one. */
    readonly cumulativeNeeded?: Dec;
    /** Cash that may be used for this bill on its due day (after funding and outside cash). */
    readonly availableAfter?: Dec | null;
    readonly shortfallBefore: Dec | null;
    readonly shortfallAfter: Dec | null;
    readonly beforeLiquidation: boolean;
  }[];
  /** Every bill due next, also those this order changes nothing about. `after`: whether what can leave reaches it while the trades are open. Left out: nobody worked it out. */
  readonly bills?: readonly (DraftImpact['billsInDanger'][number] & { readonly after: 'covered' | 'breached' | 'unknown' })[];
  readonly smallestCut: {
    readonly is: 'none_needed' | 'cut' | 'skip_order' | 'unknown';
    readonly maxSafeSize: Dec | null;
    readonly minCutBase: Dec | null;
    readonly minCutQuote: Dec | null;
    readonly belowMinOrder: boolean;
    readonly why?: string;
  };
  /** Only where the market's list counts in another dollar coin: what one of it is worth, for a size that is said in dollars. Null: not known. */
  readonly rate?: Dec | null;
}

/** Costs in dollars, zero or more. The three parts add up exactly to `total`. */
export interface InAndOut {
  total: Dec;
  /** The gap between the best buyer and the best seller. */
  spread: Dec;
  /** What this size pays beyond the best price, on both sides. */
  slippage: Dec;
  fees: Dec;
}

/** What fits: all the free money in one market now, with one percent of it kept back. `plug.preview` says the same for this
 * size; for a market whose order book isn't open here, this counts at the best price and the preview then adds the depth. */
export interface Fit {
  market: MarketId;
  side: Side;
  /** What was asked for, or the most this market allows at this size. */
  leverage: Dec;
  size: Dec | null;
  value: Dec | null;
  margin: Dec | null;
  /** Without a stop. Null with `noLiquidation`: no price takes it. */
  liquidation: Dec | null;
  noLiquidation?: boolean;
  /** How far the price is from liquidation: "0.099" is 9.9 %. */
  room: Dec | null;
  /**
   * What a usual day does to it: `share` is how far the price moved in the middle one of the last thirty days, up or down, and `amount` is
   * that in dollars for this size. Null until those days are read.
   */
  usualDay: { share: Dec; amount: Dec | null } | null;
  /** Why it can't be opened now, in a few words. The figures may be there all the same, for example at an old price. */
  why: string | null;
}

/**
 * What a long would have lived through: everything the account is worth, put into one market at a past price, until now. Counted from the
 * market's own candles, before fees and funding. `gone`: the price at which it would have been liquidated on the way; nothing after it counts.
 */
export interface Lived {
  leverage: Dec;
  entry: Dec;
  size: Dec;
  value: Dec;
  /** What it would have made or lost by now, and that as a share of the money put in. */
  result: Dec;
  share: Dec;
  best: { at: Time; price: Dec; result: Dec };
  worst: { at: Time; price: Dec; result: Dec };
  gone: { at: Time; price: Dec } | null;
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
  /** Only where it can do nothing but make a trade smaller: a press still sends it until then, exactly as it was read, while a newer one is on its way. */
  readonly goesUntil?: Time;
  /**
   * What a person would decide anew since the last review of the same draft: the position, its stop or target, the leverage, a new warning, a
   * price that got noticeably worse, a size or a fee that moved by more than a twentieth. A tick isn't one. Show it, and ask for a new press.
   */
  readonly changed?: readonly string[];
}
/** Nothing went out. */
export interface Refused {
  readonly refused: string; // a stable code
  readonly words: string;
  /** What the person can allow right here. Afterwards the same draft can be reviewed again. */
  readonly next?: NonNullable<Problem['next']>;
  /** Something couldn't be read just now, and nobody said no: the same draft is worth asking again, and a screen does that by itself. */
  readonly again?: true;
}
export type Outcome =
  | {
      result: 'accepted';
      filled: Dec;
      price: Dec | null;
      orders: readonly string[];
      protected: boolean;
      /**
       * What is open in its market once it filled: read afterwards, and exactly what was open before and what filled of it make. Null: nothing.
       * Absent: it isn't known yet, and that never means that nothing is open.
       */
      left?: { side: Side; size: Dec } | null;
      /** When one press was several orders, each with its own answer. "All clear" only when every part is done. */
      parts?: readonly {
        market: MarketId;
        words: string;
        state: 'done' | 'refused' | 'unanswered';
        /** What filled before a partial refusal, in base. Present only when some size already went through. */ filled?: Dec;
        /** What the trade it closed earned: its `Trade.result`. */ result?: Dec;
        /**
         * Only of one order of a `ladder`: whether that order is there or has filled, whatever became of the stop and the target that came with it. Absent:
         * this part is something else, such as the leverage that was set first.
         */
        placed?: boolean;
        /** Only of a part without an answer: the name its press goes by, under which `Told.review` says what became of it. */
        press?: string;
      }[];
      /** Only of a margin whose `most` was taken out: what really came out, never more than the review said. */
      took?: Dec;
      /** Several markets: what everything this press closed earned, fees and funding included, the sum of its `parts`. Of one market says `Plug.records`. */
      earned?: Dec;
    }
  | { result: 'refused'; code: string; words: string }
  /**
   * It may have gone out. The market stays held until the engine knows, and nothing sends it again.
   * `presses`: every press in it that has no answer, by the name under which `Told.review` says what became of it. Absent: nobody can say which answer is
   * this one's, and then it stays unknown here. `atOnce`: what the rest of it was told at once, which stays true whatever is heard later.
   */
  | { result: 'unanswered'; words: string; presses?: readonly string[]; atOnce?: string };

/**
 * How far from the best price an order may go, as shares. `open`: an order at the market. `close`: a close at the market. Null: as far as `most`, the largest
 * that is taken at all. Where that isn't read yet it is null too.
 */
export interface Slippage {
  open: Dec | null;
  close: Dec | null;
  most: { open: Dec | null; close: Dec | null };
}

/** Between the press and the answer. An engine that takes it always says `left`: until then a screen says that nothing is sent. */
export interface Underway {
  /** The person gives it up. Before `left` nothing goes out any more, and the answer says so (`next.stopped`). After it this changes nothing. */
  stop: AbortSignal;
  /** It is leaving now. It can't be taken back, and only its answer ends it. */
  left(): void;
  /**
   * Nobody read its review: one press with one-click trading on (`base/at-once.ts`), and what the person said yes to. The engine and our service then take one
   * order with its own stop and target, worth that much at most, and answer anything else with a code of `REVIEWED_INSTEAD`. Nothing was sent then.
   */
  atOnce?: AtOnce;
}
/** What one press may send without a review. `market`: an order at the market too. `most`: the largest, in the market's own dollars. */
export interface AtOnce {
  readonly market: boolean;
  readonly most: Dec;
}

/**
 * A market that takes no new order, because the last one may still arrive. It survives a reload and holds in every tab.
 * It ends only when the exchange shows the order or says that it can never come, never because time has passed.
 */
export interface Hold {
  market: MarketId;
  since: Time;
  /** The name of its press: what becomes of it is told under exactly that one (`Told.review`). */
  review?: string;
  words: string;
  orderId?: string;
}

/** What became of something that had no answer. */
export interface Told {
  market: MarketId;
  at: Time;
  /** The one press this is about, by the name its answer gave (`Outcome`). A market and a time are no name: two presses can share both. */
  review?: string;
  words: string;
  /** It did arrive, and it bought, sold or rests. */
  reached: boolean;
  /** An order itself arrived, and nothing that was asked for with it is left unsent or left over: nobody has to do anything. Without it, `reached` may only speak of a stop or a cancel. */
  whole?: boolean;
}

/** The whole account at other prices: point at a price in the chart, and everything answers. */
export interface WhatIf {
  /** Null, like `free`, while the account couldn't be read. */
  equity: Dec | null;
  /** `equity` there, less what it is now. Not there: a trade that moves counts in another dollar coin, and at what rate isn't known. */
  change?: Dec;
  /** It can't be ruled out that the exchange closes some of it by force on the way. Say it: `ends` then only names what is sure. */
  unsure?: boolean;
  /**
   * Only where some of it is closed by force: `change` when the exchange also keeps what was left behind those trades. It may. Null: how much
   * that is isn't known.
   */
  worst?: Dec | null;
  /** In dollars. Null: one of them counts in another dollar coin, and at what rate isn't known. */
  openProfit: Dec | null;
  free: Dec | null;
  positions: readonly {
    market: MarketId;
    profit: Dec;
    /** What the trade makes from its first fill when it closes there: all fees, funding and what closed before. The same sum as `ifStop`. */
    whole?: Dec;
    /** How many waiting orders fill on the way there. What they add or close is counted. Absent: none does. */
    fills?: number;
    /** Only with `fills`: everything of its own that fills on the way there, the nearest first. The stop and the target are among them. */
    met?: readonly { what: 'buy' | 'sell' | 'stop' | 'target'; price: Dec }[];
    ends: 'stop' | 'target' | 'liquidation' | null;
    /** The price it left at, or stands at there; and how far that is from its stop: "0.031" is 3.1 %. */
    price?: Dec;
    toStop?: Dec | null;
  }[];
  /**
   * The markets without a trade where a waiting order fills on the way there. What each makes is in `change`. `met` and `ends` as above; where the
   * exchange closes it by force, that is the last of `met`. `profit`: null where it can't be worked out; then it is in no sum, and whoever shows
   * the sum says so.
   */
  opened?: readonly {
    market: MarketId;
    profit: Dec | null;
    met: readonly { what: 'buy' | 'sell' | 'stop' | 'target' | 'liquidation'; price: Dec }[];
    ends: 'stop' | 'target' | 'liquidation' | null;
  }[];
}

/** "long btc risk 200 stop 44200 target 2r" */
export interface Said {
  draft: Draft | null;
  /** What it understood, word by word, so that a screen can colour it. */
  parts: readonly { text: string; means: string | null }[];
  problems: readonly Problem[];
  /** Ways to go on typing. Each is the whole line, so a screen puts it in place of what is there. */
  next: readonly string[];
  /**
   * The sentence as it was meant, where that isn't what was typed: "buy 500, no wait, 300 of eth" is "buy 300 of eth". Whoever reads the words once more
   * reads these. Null: it was taken back, or a correction in it wasn't understood, so nothing may be made of the words at all.
   */
  meant?: string | null;
}

// ---------------------------------------------------------------- the plug

/** A wallet somebody brought. `address` opens it and waits for their yes: it gives its address and signs nothing. Null: it gave none. */
export interface OwnWallet {
  readonly name: string;
  address(): Promise<string | null>;
}

export interface SpreadTerms {
  minutes: number;
  vary: boolean;
}
export type Spread = import('@intafaced/contracts/trade-spread-procedures').SpreadOrder;
/** An order that the exchange itself works off in small pieces over time (a TWAP), started in another app. We show it and never change it. */
export interface OverTime {
  readonly id: string;
  readonly market: MarketId;
  readonly side: 'buy' | 'sell';
  /** In all, and how much of it has traded. Null: the exchange didn't say. */
  readonly size: Dec;
  readonly filled: Dec | null;
  readonly closesOnly: boolean;
  /** Null: it hasn't begun, and waits for `startsAt`. */
  readonly ends: Time | null;
  readonly startsAt: { readonly price: Dec; readonly above: boolean } | null;
}
export interface Plug {
  overTime?: Live<readonly OverTime[]>;
  /** Schedules on this person's own account. Pausing or stopping leaves filled trades alone. */
  spreads?: { orders: Live<readonly Spread[]>; change(row: Spread, action: 'stop' | 'pause' | 'resume'): Promise<boolean> } | undefined;
  payPlan?: Live<import('./plug/payday.ts').PaydayPlan>;
  previewBill?(
    bill: Pick<import('./plug/payday.ts').DueBill, 'id' | 'name' | 'amount' | 'dueAt'>,
  ): Promise<import('./plug/payday.ts').BillEstimate | null>;
  editPayday?(change: import('./plug/payday.ts').PaydayEdit): Promise<import('./plug/payday.ts').PaydayReply>;
  payFills?: Live<readonly Fill[]>;
  readPayHistory?(address: string, signal: AbortSignal): Promise<import('./plug/payday.ts').PastPay | null>;
  /** `practice`: play money at real prices. `test`: INTAFACED on a test network. `watching`: somebody's public address, read only. */
  readonly mode: 'practice' | 'test' | 'watching';

  /** The exchange itself lets a stop follow the price. Absent or false: no screen offers it. */
  trails?: Live<boolean>;
  /** The exchange takes several targets, each for a part. Absent or false: no screen offers it. */
  manyTargets?: Live<boolean>;
  /** The exchange holds an entry until the price breaks through, and its stop is set as it fills. Absent or false: no screen offers it. */
  stopEntries?: Live<boolean> & {
    /** What reads a typed one. It comes late, with the reader of every other line. */ reader?():
      typeof import('./base/command/stop-entry.ts') | null;
  };

  who: Live<Who>;
  markets: Live<readonly Market[]>;
  quotes: Live<Readonly<Record<MarketId, Quote>>>;
  quote(market: MarketId): Live<Quote>;
  /**
   * `group` joins levels, for example "10". Whose book is asked for stands in front, and its prices are the freshest. `beside`: this one only
   * stands next to the market that somebody trades, and takes nothing from it.
   */
  book(market: MarketId, group?: Dec, beside?: boolean): Live<Book>;
  prints(market: MarketId): Live<readonly Print[]>; // newest first
  /** An open chart needs the current bar of its own interval, even for a market beside the ticket. */
  candles(market: MarketId, step: Step, use?: 'chart'): Live<readonly Candle[]> & { older(): Promise<boolean> };
  /** What a market did long ago, to practise on its own chart: `ui/desk/past`. There `candles` ends at the chosen moment, for whoever asks. Absent: no such prices. */
  longAgo?: import('./plug/past.ts').PastPart;
  /**
   * The last day of every market by the hour, kept by our service for everybody: a list draws its small lines from this one read and asks the
   * exchange for nothing. A market it has no day of is missing here; its own `candles` have it.
   */
  lately?: Live<Readonly<Record<MarketId, readonly Candle[]>>>;
  /**
   * RSI 14 of the last closed hour of every market, worked out by our service from a week of hours: `closedAt` is when that hour ended. A market that
   * can't be told is missing.
   */
  hourlyRsi?: Live<Readonly<Record<MarketId, { readonly closedAt: string; readonly rsi: number }>>>;
  /**
   * How the contracts open in every market changed over the last 1, 4 and 24 hours, by those hours. Our service notes it for everybody, also while no
   * desk is open. A market that can't be told is missing. Empty: this exchange notes none.
   */
  interestSince?: Live<Readonly<Record<number, Readonly<Record<MarketId, InterestSince>>>>>;
  /** When rate decisions, inflation and jobs are published (`base/big-dates.ts` says them). Null: this stack asks no publisher. */
  dates?: Live<BigDates | null>;

  /** The market that stands large on the glass now: its candles are asked for before all others. Null: none does. */
  glass?(market: MarketId | null): void;

  account: Live<Account>;
  /**
   * Of the trading account, so that it ends at `equity`. With `of: 'everything'` it ends at `everything`. A day by the quarter of an hour, a week by
   * the half hour, a month by two hours, and never a moment that was guessed.
   */
  worth(range: Range, of?: Counted): Live<readonly Point[]>;
  /** `unknown` when the prices of the time in which the range begins are missing: a sum from another moment would be called "today" and be another day's. */
  change(range: Range, of?: Counted): Live<Change>;
  /** The same from the start of the range until a moment in it: the one at which `daily.away` begins, or the nearest that is known. Null: none is. */
  changeUntil?(range: Range, until: Time, of?: 'trading' | 'everything'): Change | null;
  /** The same from a moment until now. A moment at which they last looked is that very one, with the prices they saw; another is the nearest that is known. */
  changeSince?(from: Time): Live<Change>;
  /** `fees` of `change(range, 'everything')`, the same sum: it is known long before the rest, which waits for the prices of every coin. */
  fees?(range: Range): Live<Dec>;
  /** The first moment that `worth` and `change` of everything can reach back to: they had something here, and it is known what. Null: nothing yet. */
  began?: Live<Time | null>;
  /** What the trading account made or lost since a moment, fees and funding included and money moved in or out left aside. Null: nothing was
   * recorded near that moment, so nobody knows. */
  since?(from: Time): Live<Dec | null>;
  holdings: Live<readonly Holding[]>;
  /** The coins in the trading account that can be sold there, each with its stop and its target. */
  owned?: Live<readonly Owned[]>;
  /**
   * What stood here at the last visit, as `old`, until the newest answers are there, and then those: so that a page has its figures at once.
   * Only for drawing. What an order, a close or a payment holds is always worked out from `account` and `holdings`, which also say why
   * something can't be read.
   */
  seen?: {
    readonly account: Live<Account>;
    readonly holdings: Live<readonly Holding[]>;
    /** What was open. Nothing that is sent may begin from it: a trade in it can be closed by now. */
    readonly positions?: Live<readonly Position[]>;
    /** What rested there. The same holds: one of them can have filled by now. */
    readonly orders?: Live<readonly Order[]>;
    /** What the last 24 hours did, up to its time. */
    readonly day?: Live<Change>;
    /** All that Activity shows, from one reading. As `old` it is the last one that was whole: nothing in it is ever added up while a list is missing. */
    readonly activity?: Live<Drawn>;
    /** Whether the one sentence (`lines`) or a shortfall of safe money stood there: its place is then kept free from the first moment. */
    readonly said?: Live<boolean>;
  };
  positions: Live<readonly Position[]>;
  orders: Live<readonly Order[]>;
  fills: Live<readonly Fill[]>;
  trades?: Live<readonly Trade[]>; // newest first
  /** Every order of the last seven days that filled something, and every other one that the exchange still lists. The newest first. */
  records?: Live<readonly OrderRecord[]>;
  /**
   * One trade of a market from its first order until it is flat. `id` is any order, fill, stop or target of it, and `Deal.id` is the one of its address.
   * Null: what is open there now, else what was sent last, else the last one that ended.
   */
  deal?(market: MarketId, id: string | null): Live<Deal>;
  past?: Live<readonly Past[]>; // orders that are over, newest first
  /** The latest opening first. */
  beside?: Live<readonly Beside[]>;
  events: Live<readonly Event[]>;
  /** What all of `events` adds up to. Only while a public account is watched; on your own it is `money.activity(ask).sums`. */
  sums?: Live<Sums>;
  /** What their own account tells them that they didn't know: one thing to open with, and the rest for when they ask. `plug/reading.ts`. */
  reading?: Live<Reading>;
  dangers: Live<readonly Danger[]>;
  /** The same with the trade that is being drafted, as if it had gone through. */
  dangersWith?(draft: Draft): readonly Danger[];
  /** Known only where the past is known: today on a public account that is watched. */
  insights?: Live<readonly Insight[]>;
  /** The first ten seconds, in sentences. Only while a public account is watched; on your own it is `unknown`. */
  glance?: Live<readonly Glance[]>;
  /** The journal of the public account that is watched, from what anybody can read. The own one is `rest`. */
  story?: Story;
  /** What a watched account made in a range by the exchange's own books, before its parts are read. */
  gained?(range: Range): Live<{ total: Dec; way: readonly Point[] }>;
  holds: Live<readonly Hold[]>;
  /**
   * What became of an order that had no answer, the newest first. Also of one that was sent on another page of the app. Watch it for as long
   * as you show it: what a screen showed for three seconds counts as heard. Without that, the next review of the same kind is refused once
   * and says it, so that nobody sends an order again that did arrive.
   */
  told?: Live<readonly Told[]>;
  /** The same list for a screen that only says that there is an answer, and not which: watching this one never counts as heard. */
  became?: Live<readonly Told[]>;
  /** Opaque storage scope for advice and order notices. Null until the trading account is known. */
  noticeScope?: Live<string | null>;
  /** `set` shows at once. Where it is saved with the account it answers whether that worked, and a refused change is taken back. */
  watchlist: Live<readonly MarketId[]> & { set(next: readonly MarketId[]): void | Promise<Done> };
  /** Upcoming bills over the next 45 days that this person wants kept safe while trading. Empty until entered; scoped per account. */
  bills?: Live<readonly Bill[]> & { set(next: readonly Bill[]): void };

  /** `comparison`: for a list of examples that never shows `impact`. Every check and every other figure is the same. */
  preview(draft: Draft, detail?: 'comparison'): Preview;
  /** A read used by a preview has finished. Ask again for this draft, since the answer can be for any market. */
  readonly previewChanges?: Live<number>;
  /**
   * The leverage and the margin a new trade in this market would use if its draft names none. Optional: without it, and while it
   * loads or can't be read, a screen names no margin (`Market.isolatedOnly` says it for a market that has only its own).
   */
  setting?(market: MarketId): Live<Setting>;
  /**
   * For an open trade with its own margin: how much has to go in, or can come out, for the exchange to close it by force at this price. Never
   * less than it takes. Null: that price is where it is now, or it can't be told yet. A `preview` of a `margin` draft reads what it needs.
   */
  marginFor?(market: MarketId, price: Dec): { change: 'add' | 'take'; amount: Dec } | null;
  /** With `after`, as if that draft had gone through: while an order is being looked at, it is exactly what can hurt. */
  whatIf(prices: Readonly<Record<MarketId, Dec>>, after?: Draft | null): WhatIf;
  /** What is there already, never a wait. Null: too little of the past is known. */
  lasts?(draft: Draft): Lasts | null;
  /** Warm `lasts` in the background for the draft currently being typed on screen. */
  warmLasts?(draft: Draft): void;
  /**
   * They pressed to send this draft: on a button that is off, or for its review (`answer`). It sends nothing and only takes note of what their own daily
   * limit alone holds back (`live/lines/held-back.ts`).
   */
  tried?(draft: Draft, answer?: Promise<Reviewed | Refused>): void;
  /**
   * How far from their entry this person usually puts a stop, as a share of it: "0.009" is 0.9%. Null: their own past stops aren't steady,
   * or too few are known. `base/usual-stop.ts` says when they are and turns it into a price. Only an offer: it never fills in or sends.
   */
  usualStop?: Live<Dec | null>;
  /** In this browser, for the trading account that stands here. Its time is 0 while nobody knows which one that is, and then nothing is written. */
  usualSize?: Live<UsualKept | null> & { set(next: UsualKept | null): void };
  /** The free money in each of these markets now, for a list. Cheap enough for forty rows at every price. `side` is long when absent. */
  fits?(markets: readonly MarketId[], leverage: Dec, side?: Side): readonly Fit[];
  /** Null: too little is known, or it is less than one step of the market. `since` is the opening time of one of that step's candles. Cheap. */
  lived?(market: MarketId, step: Step, since: Time, leverage: Dec): Lived | null;
  /** `pasted`: somebody else may have written it, so it never means the market on screen. `owns`: outside the desk, bare "buy" prefers the spot coin. `alternatives`: competing speech-recognition transcripts. */
  say(text: string, here: MarketId | null, how?: { pasted?: boolean; owns?: boolean; alternatives?: readonly string[] }): Said;
  /**
   * Reads everything again, checks every rule and fixes the result for the person to see. No market order on a price older
   * than 15 seconds. A close is never refused because a read failed: it can only make a position smaller. `along`: starts
   * `lasts` in parallel without delaying the review once it answers.
   */
  review(draft: Draft, along?: 'lasts'): Promise<Reviewed | Refused>;
  /** Sending the same `Reviewed` twice is one order. Once the review is over nothing leaves any more: a send that hasn't left by then is refused. */
  send(reviewed: Reviewed, underway?: Underway): Promise<Outcome>;

  /**
   * "Paste your address and see your own positions." The product opens again on that public account, read only:
   * `mode` is `watching` and every draft is refused. `null` goes back to your own. Absent where it can't be done.
   */
  look?(address: string | null): Promise<
    | {
        address: string;
        /** Said once: "That was a key that signs orders. …" */ words?: string;
        /** The address of the page they borrowed it from: that is where they go now. */ back?: string;
      }
    | Refused
  >;
  /** The wallets of this browser, for somebody without an account who wants to see their own trades. Finding them asks them nothing. */
  ownWallets?(): readonly OwnWallet[];
  /** Public accounts for whoever has no address at hand. They open even without a network. */
  examples?: readonly Example[];
  looking?: Live<Looking | null>;
  /** The public account that Home and the desk show at once, and what is asked about it: `plug/copy.ts`. Only while `mode` is `watching`. */
  borrowed?: import('./plug/copy.ts').Borrowed;
  /**
   * Three to five accounts for whoever has no address at hand, picked now among those that trade this minute: "$84M account,
   * 12 positions". It starts picking when a screen first watches it, and shows the recorded `examples` until then.
   */
  toWatch?: Live<readonly Example[]>;

  /** The orders they began to write and haven't sent, in this browser alone: `plug/unsent.ts`. Absent where nothing is kept. */
  unsent?: import('./plug/unsent.ts').UnsentPart;
  /** Their own largest slippage. Absent where nothing is kept, or nothing can be sent. */
  slippage?: Live<Slippage> & { set(next: Pick<Slippage, 'open' | 'close'>): void };
  /** What a person set up (layouts, keys, sizes, drawings). It belongs to their account and follows them to the next machine. */
  kept?<T>(
    name: string,
    first: T,
  ): Live<T> & { /** May say whether it was kept, so an effect never hands its answer on. */ set(next: T): unknown };
  /**
   * Keeps how the desk (`last`) or Home looks for the first moment of this person's next visit (`live/last-picture.ts`). `draw` gives it, for whoever this is,
   * and is asked while nobody needs the page. What it returns ends that. Absent for an account that is only looked at.
   */
  lastPicture?(of: 'last' | 'home', draw: (user: string | null) => Promise<{ readonly picture: Blob } | null>): () => void;
  /** Home, Markets, a coin's page, search, lists, price alerts, messages, and buying without the desk: `plug/markets.ts`. */
  daily?: MarketsPart;
  /** The door, the first minutes and the account: signing in, security, devices, keys, notes, settings. See `plug/person.ts`. */
  person?: PersonHere;
  /** What the person has, what may leave and what is on its way: `plug/money.ts`. */
  money?: Money;
  /** Money behind two keys at an address of its own: `plug/protected.ts`. Absent wherever it is switched off. */
  protected?: Protected;
  /** A public account of the real exchange as their play money: `plug/copy.ts`. Absent where nothing can be copied. */
  copy?: CopyPart;
  /** Every finished trade of a public address, to look at: `plug/real-trades.ts`. Absent where our service reads none. */
  real?: import('./plug/real-trades.ts').RealTrades;
  /** Fresh dollars where the money isn't real, and the accounts from before: `plug/runs.ts`. Absent everywhere else. */
  runs?: import('./plug/runs.ts').RunsPart;
  /** Our rooms beside the app that run right now: `plug/next-door.ts`. */
  nextDoor?: Live<readonly import('./plug/next-door.ts').NextDoor[]>;
  /** The journal, a person's own rules, help and status: `plug/rest.ts`. Help is there; each other part is absent where it can't be done. */
  rest?: Pick<Rest, 'find' | 'told' | 'asks'> & Partial<Rest>;

  /** "A trade may cost me 100. Three of those, and my day is over." Kept by the engine, whatever a screen does: `plug/promise.ts`. */
  promise?: import('./plug/promise.ts').PromiseHalf;

  /** "If btc closes the hour below 44k, close half": orders that wait for the market. */
  waits?: import('./plug/waits.ts').Waits;
  /** Saved scans that are watched with the app closed. Absent: only an open desk can watch one. */
  scanAlerts?: import('./plug/scans.ts').ScanAlerts;
  /** What stands at the exchange when the last page closes, and what doesn't. */
  leaving?: Live<import('./plug/waits.ts').Leaving>;
  /** The same summary plus the 24-hour check. Only watch while answering "Can I walk away?". */
  walkAway?: Live<import('./plug/waits.ts').Leaving>;
  /**
   * They leave: our service keeps how everything stands now and tells them once when that changes. `not_covered`: to the service a trade isn't covered whole.
   * `not_linked`: it doesn't look after this account. Null: it didn't answer, so nobody watches.
   */
  watchAway?(): Promise<'watching' | 'not_covered' | 'not_linked' | null>;
  /** Why each trade was taken, in the person's own words, and its setup: `plug/notes.ts`. Absent on an account that isn't theirs. */
  notes?: import('./plug/notes.ts').Notes;
  /** Whether their checklist was ticked at the order that opened each closed trade: `plug/checks.ts`. Absent on an account that isn't theirs. */
  checks?: import('./plug/checks.ts').TradeChecks;
  /** What each closed trade risked and how far it went while open: `plug/measured.ts`. Only watch it where that is shown. */
  measured?: Live<import('./plug/measured.ts').Measured>;
  /** A trade that somebody shared, and a link to one of the own ones: `plug/shared.ts`. */
  shared?: import('./plug/shared.ts').Shared;
  /** Orders that leave the money in the person's own wallet until it trades: `plug/from-wallet.ts`. */
  fromWallet?: import('./plug/from-wallet.ts').FromWallet;
  /** Money between people, by their handles: `plug/pay.ts`. */
  pay?: import('./plug/pay.ts').Pay;
  /** Isolated ten-minute twin-future replay: `plug/replay.ts`. Absent where the exchange does not offer it. */
  replay?: ReplayPart;
  /** An idea in somebody's own words, tested on the past: `plug/lab.ts`. */
  lab?: LabPart;
  /** What following a public trader would have left: `plug/follow.ts`. It reads, and sends no order. */
  follow?: FollowPart;
  /** The rooms that came later, each a file of its own: `plug/more.ts`. */
  more?: import('./plug/more.ts').More;
  /** Payments above the limit of a card that they shared. Each waits a few minutes for their yes. */
  cardAsks?: Live<readonly import('./plug/rooms/card.ts').CardAsk[]>;
  /** What cashiers of their shops ask them to give back. */
  shopAsks?: Live<readonly import('./plug/rooms/shop.ts').RefundAsked[]>;
  /** Refunds of dollars that they signed and that haven't left their wallet. */
  backsWait?: Live<readonly import('./plug/rooms/get-paid.ts').BackWaiting[]>;
  /** The other wallet that what they sell is paid into once its day is over, while it can still be stopped. One at most. */
  intoWaits?: Live<readonly import('./plug/rooms/get-paid.ts').IntoWaiting[]>;
  /** What trades without them, such as a tested idea, and the press that stops all of it: `plug/alone.ts`. Absent where nothing can. */
  alone?: import('./plug/alone.ts').AlonePart;
  /** What of theirs is open beside the trades of the account: `plug/also.ts`. */
  also?: Live<import('./plug/also.ts').Also>;
  /** Historical clock for an isolated desk. Quote delivery can be recent while the price is historical. */
  replayAt?: Time;
  /** Until when the minutes after `replayAt` are hidden from whoever looks. With it a chart shows all of that time and keeps the room of what is still to come. */
  replayUntil?: Time;
  /** One short sentence with one button at the seven moments that matter, behind the `one-line` switch: `plug/lines.ts`. */
  lines?: import('./plug/lines.ts').Lines;
  /** What the newest stop loss of the last twelve hours sold, beside the price now. Read only while somebody asks, and it stays after "OK" on Home. */
  stopSold?: Live<import('./plug/lines.ts').StopSoldNow>;
  /** Safe-money protection unified with upcoming bills, behind the `one-line` switch: `plug/safe-money.ts`. */
  safeMoney?: import('./plug/safe-money.ts').SafeMoneyPart;
  /** "You can spend", and what trading could add: `plug/spend.ts`. */
  spend?: import('./plug/spend.ts').SpendPart;
}
