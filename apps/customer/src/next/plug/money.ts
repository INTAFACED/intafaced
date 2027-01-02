/**
 * MONEY: what a person has, where it lies, what may leave, and what is on its way. It is the plug's part for the money rooms:
 * `plug.money`, joined in `plug.ts` as one optional field.
 *
 * One question, one answer. Two screens that each do the same sum end up showing two answers. So a screen shows these figures and never adds or subtracts one itself:
 *
 * | A person asks | The one answer |
 * |---|---|
 * | What do I have? | `account.everything`: the sum of `holdings`, and what lies in my other wallets (`money.elsewhere`). Money between two of my own places is in it, marked `onItsWay` |
 * | What is left out of that? | `money.missing`, by name. Show it beside the total: "without your wallet on Base" |
 * | Where does it lie? | `money.places`, one for each `Holding.where` |
 * | What can a new trade use? | `account.free` |
 * | What may leave? | `Place.mayLeave`, and all together `money.mayLeave` |
 * | Why not all of it? | `Place.stuck`. `value` is `mayLeave` plus everything in `stuck`, to the cent (see `Place`) |
 * | How much can I type here? | `Way.most`. `Place.mayLeave` is worked out from the same ways, so a headline can't promise what a form refuses |
 * | Where is my money now? | `money.moves`: every move from the first second to the last, and where the money is |
 * | What does it cost, what arrives? | Before: `MoneyPreview`. After: `Move`. Both say what lands, not only what leaves |
 * | What did I earn? | `money.results(range).total`, the same figure as in `change(range, 'everything')` |
 * | What did this trade earn? | `Trade.result` in `money.trades` |
 * | What came in, what went out, what did I pay? | `money.activity(ask).sums`: the sums of exactly the lines below them |
 *
 * Money moves in the same way as an order: seen once (`review`), confirmed once (`send`), sent once. Sending the same
 * review twice is one move, and a lost answer is looked up, never sent again.
 */
import type { Dec, Draft, Event, Holding, Live, MarketId, Range, Refused, Side, Time, Trade } from '../plug.ts';

/** The three places a person's money lies in: their own wallet, the trading account, and spending (the payment partner). */
export type Where = Holding['where'];

// ---------------------------------------------------------------- what I have

/** Why some of the money in a place can't leave now. */
export interface Stuck {
  /**
   * `loan`: what they borrowed on their coins, below zero. It is in what may leave, and no money of theirs. `lent`: dollars of theirs that the exchange lent on
   * for them, which lie there again once they take them back.
   */
  why: 'positions' | 'orders' | 'coins' | 'check' | 'too little' | 'bills' | 'card' | 'loan' | 'lent' | 'other';
  /** "Behind your open positions". */
  words: string;
  amount: Dec; // in dollars
  /** When it is free again by itself, if that is known. */
  until: Time | null;
  /** The same amount, thing by thing, the largest first: each position, each order, each coin. They add up to `amount`. */
  parts?: readonly StuckPart[];
  /** Of `bills`: the one that is due first. The others are in `parts`. */
  bill?: { name: string; due: Time };
}
/** One thing that keeps money from leaving the trading account although it lies free there. */
export interface Because {
  /** `unread`: something couldn't be read, so nobody can say how much may leave. */
  what: 'trade' | 'order' | 'unread';
  /** Whose trade, or whose waiting orders. Null: more than one market, or the account itself. */
  market: MarketId | null;
  /** A whole sentence of the exchange, with the most it may need. Those amounts need not add up to what is kept back: "Your BTC trade has no stop loss, so up to $600.60 stays behind it." */
  words: string;
}
export interface StuckPart {
  id: string;
  /** "BTC long 10×", "Buy 0.5 ETH at 1,650". */
  words: string;
  market: MarketId | null;
  amount: Dec;
  /** What would free it, one step before its own review: "Close it", "Cancel it". */
  free: { words: string; draft: Draft } | null;
  /** Of a wallet: only the network's own coin is missing there. `dollars`: what of it is dollars, which can be paid by name without that coin (`base/by-name.ts`). */
  lacks?: { coin: string; network: string; chainId: number; dollars: Dec };
}
/**
 * One place, in dollars and whole cents as they are written. `value` = `mayLeave` + the sum of `stuck`, and the places come to `account.everything`
 * to the cent, together with what is on its way. `mayLeave` is rounded down, as in the form. The part of a cent that this leaves stands with what
 * is held. Where nothing is held that could take it, `value` alone has it, and is mostly a cent more than its parts, never more than three.
 */
export interface Place {
  where: Where;
  name: string; // "Your wallet"
  /** Who holds it: "Only you", "Hyperliquid", the partner's name. Empty as long as nobody said it: then a screen says nothing. */
  keptBy: string;
  /** Of the trading account: nothing takes money out of it but the signature of their own wallet. Missing: nobody said it, or nothing can leave there. */
  yours?: true;
  /** The person's own address there, when there is one. */
  address: string | null;
  /** Of a wallet: the networks whose coins are counted here, by name. What it holds on another one isn't in `value`. */
  on?: readonly string[];
  /** The sum of the `holdings` that lie here and have arrived, as they are written (`Holding.cents`). */
  value: Dec;
  mayLeave: Dec;
  /**
   * Of trading, where `mayLeave` is only what the exchange lets go. `checking`: what the open trades can spare is being worked out, so no amount is said yet.
   * `exchange`: nobody can tell it now, and the amount is called what it is. Left out: both limits are in it.
   */
  limit?: 'checking' | 'exchange';
  stuck: readonly Stuck[];
  /** Of the trading account: why less may leave than lies free, the largest first. Missing: nothing more is kept back, or its exchange doesn't say. */
  because?: readonly Because[];
  /** Of Spending: what may still go to others now by the limit for 24 hours. `everything`: what leaves the wallet counts too. Missing: nobody said it. */
  day?: { readonly left: Dec; readonly everything: boolean };
  /** `unknown`: it couldn't be read, or what could be holds nothing. Its figures are then zero with a line in `gaps`: never show them alone. */
  read: 'known' | 'old' | 'unknown';
  at: Time;
  /** Beside a copied account, and so not in `account.everything` (`Holding.aside`). */
  aside?: true;
}
/** Something the total doesn't count, because it couldn't be read or has no price. One gap never hides the rest. */
export interface Gap {
  id: string;
  where: Where | null;
  /** "Your wallet on Base couldn't be read", "200 TESTUSD has no price". */
  words: string;
  /** Why, and what happens next, in a sentence of its own. `words` stay as they are: other sentences are made of them (`leftOut`). */
  why?: string;
  asset: string | null;
  /** More than two coins that couldn't be read, by name. */
  coins?: readonly string[];
  amount: Dec | null;
  since: Time;
  /** It lies beside a copied account, so the total is whole without it. */
  aside?: true;
  /** The wallet was never connected for trading. Asking again changes nothing: only the person can. */
  unconnected?: true;
}

/** A lot of one coin in such a wallet. */
export interface ElsewhereCoin {
  readonly asset: string;
  readonly name?: string;
  readonly where: 'wallet' | 'trading';
  readonly amount: Dec;
  readonly value: Dec;
  readonly cents: Dec;
}

/**
 * A wallet of theirs that isn't the open one, with the trading account it has of its own, in the cents that come to `account.everything` together with the
 * places of the open one. Nothing of it can be traded or paid with while another one is open. Null: that one couldn't be read, which is no zero.
 */
export interface Elsewhere {
  readonly address: string;
  /** INTAFACED made it. Else they brought it, and its name is known only while it is open. */
  readonly ours: boolean;
  readonly wallet: Dec | null;
  readonly trading: Dec | null;
  /** On its way to it or from it, and in no wallet yet. Left out: nothing is. */
  readonly onItsWay?: Dec;
  /** What these two are made of: what each lot is worth exactly, and in the cents that come to them. Left out: one of them couldn't be read. */
  readonly coins?: readonly ElsewhereCoin[];
  /** Its trading account is a copy of somebody's, which is a total of its own: nothing of this wallet is in the total. */
  readonly copy?: true;
}

/**
 * Everything a person has, in the pieces a hand can take: what can leave, and what is held and by what. All pieces together are
 * `account.everything`, and those with `leaves` are `money.mayLeave`.
 */
export interface Piece {
  /** "trading-dollars", "wallet-coins", "trading-positions". */
  id: string;
  kind: 'dollars' | 'coins' | 'positions' | 'orders' | 'on its way' | 'other';
  where: Where;
  words: string;
  amount: Dec; // in dollars
  leaves: boolean;
  parts: readonly PiecePart[];
}
export interface PiecePart extends StuckPart {
  asset: string;
  /** Of that asset, when it is a coin. */
  many: Dec | null;
}

// ---------------------------------------------------------------- how it can move

/** One way for money to go from A to B now. If it isn't in this list, no screen offers it. */
export interface Way {
  /** `in` brings money from outside: there is no form, only `address` to send to. */
  id: string;
  from: Where | 'outside';
  to: Where | 'somebody';
  asset: string;
  /** The most and the least that can be typed now. The fee is inside the amount. */
  most: Dec | null; // null from outside
  /** Out of trading: what of `most` the open trades can spare, and so what a form offers (`base/can-go.ts`). Missing: all of it, or nobody can tell. */
  spares?: Dec;
  least: Dec | null;
  /** All fees together, in `asset`. Null: not known, and the screen says so. */
  fee: Dec | null;
  /** What the network is expected to take now of this very coin, where it takes its fee in it. The form and the review say the most of it. Missing: it takes none, or nobody knows yet. */
  ownFee?: Dec;
  /** "1 USDC to Hyperliquid", "The network's fee is paid in ETH". */
  feeWords: string;
  /** Out of the wallet, and we pay its network: it costs them nothing. */
  weSend?: true;
  /** How long it normally takes, in seconds. */
  takes: number | null;
  /** What the person has to do on the way. */
  needs: readonly ('code' | 'signature')[];
  /** Out of trading into the wallet: the coin it lacks to go on from there, because that network takes its fee in it. Null: it lacks none. Missing: nobody knows. */
  dry?: string | null;
  /** Two when the money rests in the person's own wallet halfway. */
  legs: 1 | 2;
  /** Why it doesn't work now, until when, and the step that opens it. Null: it works. */
  /** `closed`: it isn't about this moment. It stays so until something else happens first, so a page that offers the ways leaves it out. */
  off: { words: string; until: Time | null; next?: { words: string; start(): Promise<void> }; closed?: true } | null;
  /** Out of trading: why no more than `most` may leave, in whole sentences. Missing: nothing but the account itself sets it. */
  because?: string;
  /** Only from outside. */
  address?: string;
  network?: string; // "Arbitrum"
  /** Out of the wallet to somebody: the same network by its number. Two sources can name one network differently. */
  chainId?: number;
  /**
   * What loses money on this way, worst first. Always on screen beside the address, never behind an "i":
   * "Less than 5 USDC is never credited and doesn't come back."
   */
  dangers: readonly string[];
}
/** Somebody money was sent to before, or whose address is saved. */
export interface Somebody {
  id: string;
  name: string | null;
  address: string;
  lastSent: Time | null;
  times: number;
  /** A new address may have to wait before money can go there. */
  opens: Time | null;
}

// ---------------------------------------------------------------- moving it

/** What a person is about to do. `amount` is what leaves, fee included. `all` is the way's `most`, worked out again at the review. */
export type MoneyDraft =
  /** Between two of their own places. A deposit from the wallet is wallet to trading; a withdrawal is trading to wallet. */
  | { do: 'move'; asset: string; amount: Dec | 'all'; from: Where; to: Where; payday?: string }
  /** To another person. It can't be undone. `network`: by its name, where the address takes it on that one only. */
  | { do: 'send'; asset: string; amount: Dec | 'all'; from: Where; to: string; note?: string; network?: string };

export interface MoneyProblem {
  field: 'amount' | 'asset' | 'from' | 'to' | 'account';
  words: string;
  /** `stops`: it can't be reviewed. `warns`: shown, and it may go on. */
  weight: 'stops' | 'warns';
  /** Nothing is wrong: what it takes to judge the draft is still being read. */
  reading?: true;
}
/** What the draft would do, from what is known this moment. Cheap: ask on every key press. */
export interface MoneyPreview {
  problems: readonly MoneyProblem[];
  way: Way | null;
  amount: Dec | null;
  fee: Dec | null;
  /** What the wallet pays its network for it, beside `fee`: about, in the network's own coin, and in dollars where its price is known. Only a review knows it. */
  gas?: {
    readonly asset: string;
    readonly amount: Dec;
    readonly worth: Dec | null;
    /** The network never gets more than that: the wallet we made signs for no more. Left out: their own wallet names the fee. */
    readonly most?: { readonly amount: Dec; readonly worth: Dec | null };
  };
  /** What lands. `amount` less `fee`. */
  arrives: Dec | null;
  takes: number | null;
  /** "Every trade still reaches its auto-sell." Only where that is so; where it isn't, a problem says what would happen. */
  keeps?: string;
  /** Dollars in both places before and after. `to` is null when it goes to somebody. */
  from: { before: Dec; after: Dec } | null;
  to: { before: Dec; after: Dec } | null;
  /** What the open positions feel: the liquidation nearest to the price, before and after. Only when money leaves or reaches trading. */
  risk: { market: MarketId; before: Dec | null; after: Dec | null } | null;
  /** The same for every open position, the nearest to its liquidation afterwards first. `room` "0.099": the price has 9.9 % to go. */
  risks?: readonly Risk[];
}
export interface Risk {
  market: MarketId;
  side: Side;
  before: { liquidation: Dec | null; room: Dec | null };
  after: { liquidation: Dec | null; room: Dec | null };
}
/** What the person must do in the review before Confirm works. The engine refuses the send without it. */
export type Must =
  /** Type the last four characters of the address. */
  | { must: 'last four'; words: string }
  /** Say yes to one named risk: a first address, a contract, an address that looks like another one. */
  | { must: 'accept'; id: string; words: string };

declare const sealedMoney: unique symbol;
/** What the person confirms, fixed. Only the engine makes one, and only this can be sent. */
export interface MoneyReviewed {
  readonly [sealedMoney]: true;
  readonly id: string;
  readonly draft: MoneyDraft;
  readonly preview: MoneyPreview;
  /** "Take 100 USDC out of trading. 99 USDC arrives in your wallet in about 5 minutes." */
  readonly words: string;
  /** What happens, step by step, in the order it happens. */
  readonly steps: readonly string[];
  readonly must: readonly Must[];
  readonly until: Time;
  /** What moved since the last review of the same draft. Show it, and ask for a new press. */
  readonly changed?: readonly string[];
}
export interface MoneyGiven {
  lastFour?: string;
  accept?: readonly string[];
}
/** The move is in `moves` in every case but `refused`. Go on there: it says what is needed next. */
export type MoneyOutcome =
  | { result: 'accepted'; move: string }
  | { result: 'refused'; code: string; words: string }
  /** It may have gone out. The move stands in `moves` as `asking`, and nothing sends it again. */
  | { result: 'unanswered'; move: string; words: string };

/** One end of a move. */
export type End =
  | { where: Where }
  /** `name`: what the person calls whoever it came from, or their handle where it was paid by name. */
  | { where: 'outside'; address: string | null; name?: string }
  | { where: 'somebody'; address: string; name: string | null };

export interface MoveStep {
  words: string; // "Left your trading account"
  state: 'done' | 'now' | 'next' | 'failed';
  at: Time | null;
  /** "5 Jan": the day a step waits for. Only a `next` one has it, as `now.words` writes it. */
  due?: string;
}
/**
 * One move of money, from the first second to the last. It survives a reload and shows in every tab. It leaves the list of
 * open ones only when the money was seen at its end, or is back. Never because time passed.
 */
export interface Move {
  id: string;
  kind: 'deposit' | 'withdraw' | 'move' | 'send' | 'receive';
  /** What every list calls it: "Moving $122 to your wallet · $1 fee", "Sent $35 to Mara", "Not moved: $20 to your wallet". The amount is what arrives (`base/carried.ts`). The same words as its line and its event. */
  words: string;
  asset: string;
  /** What leaves, what it costs and what lands: `amount` = `fee` + `arrives`. `fee` is null as long as nobody knows it. */
  amount: Dec;
  fee: Dec | null;
  arrives: Dec | null;
  /** Whoever is paid by bank or at a shop's till can get another currency than the dollars that left. */
  bankDelivery?: { currency: string; minor: string };
  /** What it cost beside `amount`: in another coin than its own, or what the wallet's network took, as its receipt says. */
  also?: { asset: string; amount: Dec };
  /** All that left the wallet, where the network took its fee in the very coin that was sent: `amount` + `also`. */
  left?: Dec;
  /** `fee` is only what was kept back for the network, which takes less. So it is a ceiling, and `amount` with it, until the receipt says what it took (`also`). */
  atMost?: true;
  /** Out of the own wallet, and it paid somebody: a bill, by card, or somebody by name. Left out: it didn't, or nobody can say. */
  paid?: 'bill' | 'card' | 'name';
  /** Out of the wallet, and we pay its network. */
  weSend?: true;
  /** Out of the own wallet for good, to a partner who pays somebody with it, and that one doesn't have it: `state` says how far that is, and not the wallet's transaction. */
  partner?: true;
  /** Into the wallet: the coin that INTAFACED put there for its network's fees. */
  forFees?: true;
  from: End;
  to: End;
  startedAt: Time;
  endedAt: Time | null;
  /**
   * `needs you`: nothing goes on until the person does `needs`.
   * `moving`: it is on its way. `late` says that it takes much longer than usual.
   * `asking`: the answer got lost. We are finding out, nothing sends it again, and its amount counts as gone from where it was.
   * `arrived`: seen at the other end. `came back`: it failed, and the money is where it was. `stopped`: nothing ever left.
   * `not credited`: it left and won't be credited, such as a deposit under the smallest amount.
   */
  state: 'needs you' | 'moving' | 'asking' | 'arrived' | 'came back' | 'stopped' | 'not credited';
  late: boolean;
  /** `moving`, and its list is behind: one of its two places shows the money already, so nothing waits for it. */
  landed?: true;
  /** It should be there by now, and the list that would say so isn't read yet. So nobody says that it is still coming. */
  unread?: true;
  /** It came back after it had arrived: whoever had it gave it back, or took back what they had paid. `undone`: a payment to a shop or of a bill ended without one, and they gave nothing back. */
  returned?: true | 'undone';
  /** So much of `amount` is held or set aside where it comes from, and still counts there. */
  waits?: string;
  /** The payday it carries out, by the key of its week (`PaydayPlan.moves`). Missing: no payday, or it was sent on another device. */
  payday?: string;
  /** It arrived in trading while another account of theirs stood there. The one that stands there now never got it. */
  elsewhere?: true;
  /** Where the money is this moment, and the sentence that says so. Never empty, also when something went wrong. */
  now: { where: Where | 'on its way' | 'somebody' | 'outside' | 'not known'; words: string };
  steps: readonly MoveStep[];
  /** When it should be there. */
  expected: Time | null;
  /** It is there, and the network can still take it back: "Received", and not "Paid" yet. */ inBlock?: true;
  needs: { what: 'code' | 'signature' | 'go on'; words: string; until: Time | null; /** Wrong codes left. */ tries?: number } | null;
  /** Why it failed or waits, in plain words. */
  problem: string | null;
  /** It can still be called back, because nothing left yet. */
  canStop: boolean;
  /** The network leaves it waiting, and the same payment can be offered more for (`reply`). `most`: what the network then gets at most, for the whole of it. */
  raise?: { asset: string; most: Dec };
  /** What anybody can check: the transaction on the network. */
  proof: { words: string; value: string; link: string | null } | null;
}
/** `raise`: the most the network may have for one that waits, as the person read it in `Move.raise`. */
export type Reply = { code: string } | { signature: 'yes' | 'no' } | { raise: Dec } | 'go on' | 'stop';

// ---------------------------------------------------------------- what I earned

/** Every column adds up: the rows to the figures above them, and `total` = `closed` + `openNow` - `openBefore` + `coins` + `funding` + `fees`. */
export interface Results {
  since: Time;
  total: Dec;
  /** Brought in by closing, before fees. */
  closed: Dec;
  /** Open profit now, the same as `account.openProfit`, and what of it stood there already when the range began. */
  openNow: Dec;
  openBefore: Dec;
  /** What the coins gained or lost. */
  coins: Dec;
  funding: Dec; // below zero is paid
  /** The same as in `Sums`. */
  pending?: number;
  fees: Dec; // below zero is paid
  rows: readonly ResultRow[]; // the biggest effect first
  /** Closed trades in the range. */
  won: number;
  lost: number;
  /** Coins without a known cost. They are left out by name and never make the rest unknown. */
  left: readonly { asset: string; amount: Dec; words: string }[];
}
export interface ResultRow {
  /** Null: fees that belong to no market, such as for a withdrawal. */
  market: MarketId | null;
  closed: Dec;
  openNow: Dec;
  funding: Dec;
  fees: Dec;
  /** `closed` + `openNow` + `funding` + `fees`. Where a coin itself is traded, `closed` is what selling it made, which `coins` above has in it. */
  total?: Dec;
  won?: number;
  lost?: number;
}

/** One day (or week, or month) of what was booked: closed trades, coins sold, funding and fees. Open profit and coins still held have no day of their own. */
export interface Day {
  /** When present, fees and results count only known amounts. Trades and funding are independent. */
  missingFees?: number;
  /** The same as in `Sums`: so many amounts of funding are still missing in its figures. */
  pending?: number;
  /** Midnight where the person is. */
  at: Time;
  closed: Dec;
  /** The same two as in `Sums`. */
  sold?: Dec;
  blind?: readonly string[];
  /** The part of `closed` that their ideas and copies made. Those trades are in no `won` and `lost`. Absent: they closed nothing. */
  ideas?: Dec;
  funding: Dec; // below zero is paid
  fees: Dec; // below zero is paid
  /** `closed` + `funding` + `fees`. */
  booked: Dec;
  /**
   * `booked` as it is written down, in whole cents, so that days add up to their week and to every longer time to the cent: what was booked since the
   * beginning is rounded where a day ends, and not each day by itself.
   */
  cents: Dec;
  /** All that was booked from the first day of the list to the end of this one. */
  soFar: Dec;
  won: number;
  lost: number;
  /**
   * Which market it came from. `booked`: the part of the day's `booked` that has one, every fee on the day it was paid. `made`: what came of the trades
   * and of the coins that were sold, those with the fees of buying and selling them, whenever they were paid. The fee of buying a coin still held isn't
   * in `made`: what that coin gained has it. Left out: coins were bought there, and nothing else. `sold`: coins themselves were sold there that day.
   */
  markets?: readonly { market: MarketId; booked: Dec; made?: Dec; sold?: true }[];
}

// ---------------------------------------------------------------- what happened

export interface TradeOnPaper extends Trade {
  readonly setup?: string | null;
  readonly note: string;
  /** See `plug/measured.ts`. */
  readonly risk?: Dec | null;
  readonly against: Dec | null;
  readonly favour: Dec | null;
}
export interface ActivityAsk {
  from?: Time;
  to?: Time;
  what?: 'money' | 'trades' | 'funding' | 'all';
  market?: MarketId;
  /** The one line that has this id, or an order of which this is a part. */
  id?: string;
  /** Words, a coin, an address, a transaction, an amount ("250", ">100", "<5") or a day ("today", "12 dec", "december"). All of them have to fit. */
  text?: string;
}
/** One line. It has the id, the time and the words of the same thing in `plug.events`. */
export interface Line extends Event {
  /** Second line: "Filled at 64,210", "To 0x12ab…9f". */
  more: string | null;
  asset: string;
  /** How much of `asset` moved, signed, where that isn't dollars. `amount` is then null: a screen writes that one in dollars. */
  coin?: Dec;
  /**
   * What it did to everything the person has, in dollars, fee included. "0" for a move between their own places. Null: nobody knows what it
   * was worth that day or what it cost. Say so, never $0. It is then in no sum, and `gaps` says that too.
   * A coin that is sold brings what it made since it was bought: until then its price moved the total and no line said so.
   */
  effect: Dec | null;
  /** The fee inside it, positive. Null: not known. */
  fee: Dec | null;
  /** A coin bought or sold: what arrived for it, a fee in the same asset paid, as in `OrderRecord.arrives`. Absent: it is no such line, or nobody can say. */
  arrives?: { amount: Dec; asset: string };
  where: Where | null;
  /** The exchange has booked it and not said yet how much it was: `amount` and `effect` are null until then. Say that, never $0. */
  pending?: true;
  /** It went into savings or came back. A list says its amount in cents, as the Savings room does, and its own page to the last digit. */
  savings?: true;
  /** They did it beside a copied account (`Holding.aside`): it isn't in `effect`, which is "0", and so in no sum. `fee` is still what it cost. */
  aside?: true;
  /** The exchange closed it by force. The same as `Fill.liquidation`: also of a part of a trade, and of one whose trade isn’t read. */
  liquidation?: true;
  move?: string;
  trade?: string;
  /** An order that the exchange filled in parts is one line: their ids, the first of them its own. */
  parts?: readonly string[];
  proof?: Move['proof'];
  /** What it bought stands on a page of its own: its place after `/my/`, "passes/<number>". */
  opens?: string;
}
/** The sums of all lines that answer the ask, also of those not read yet. `net` = the sum of every line's `effect`. */
export interface Sums {
  /** Number of missing network fees in these lines. Affected figures are subtotals. */
  missingFees?: number;
  /** How many of these lines are `pending`: what they come to is in none of these sums. */
  pending?: number;
  /** Deposits, whole: what was sent is never taken off it. The same figure as `Change.deposits`. */
  in: Dec;
  /** What was sent to somebody or to another address, below zero. The same as `Change.withdrawals`. */
  out: Dec;
  /** To and from their own sub-accounts and vaults, which no total counts. The same as `Change.apart`. Left out: nothing. */
  apart?: Dec;
  /** Before fees: what ending trades made, whole or in part, and what coins made when they were sold. */
  closed: Dec;
  /** The part of `closed` that coins made: what came back less what they had cost on average. Left out: none was sold. */
  sold?: Dec;
  /** Coins that were sold and whose cost isn't known, because some of them weren't bought here. What they made is in no sum: name them. */
  blind?: readonly string[];
  funding: Dec;
  fees: Dec; // below zero
  /** `closed` + `funding` + `fees`: what trading made. Money somebody put in or took out is not in it. */
  earned: Dec;
  /**
   * What makes `earned` another figure than the journal's, which counts closed trades only: `open` is what the trades still open have
   * paid and taken so far, `apart` the fees that belong to no trade, like those of a transfer. `earned` = every `Trade.result` + both.
   * Only for an ask without a filter: part of the lines has no such answer.
   */
  beside?: { open: Dec; apart: Dec };
  net: Dec;
  lines: number;
}
export interface Activity {
  lines: readonly Line[]; // newest first
  /** Null while a list they are made of is missing: then nobody knows what the lines come to. */
  sums: Sums | null;
  /**
   * For an ask with `text`: what the lines come to as each of them reads, which is what stands above them. The line that ends a trade says what all of
   * it made, so it counts for that, and what is listed of the same trade beside it doesn't count twice. Null: the only line says no such figure.
   */
  comesTo?: Dec | null;
  /** What these lines will never tell, in words: a network nobody reads, a coin whose cost isn't known. */
  gaps: readonly string[];
  /** What is still being asked for, by name. Every line here is right, and some may still come. Left out: nothing. */
  coming?: readonly string[];
  /** The wallet isn't connected for trading: what its trading account did is not here, and `gaps` says so. No lines then don't mean that nothing happened. */
  unconnected?: true;
  more: boolean;
}
/** The whole page of what happened, from one reading, so that its days, weeks, trades and lines say the same. */
export interface Drawn {
  /** From the first on which anything was booked, or only the last weeks of them where it is remembered from the last visit. */
  days: readonly Day[];
  weeks: readonly Day[];
  trades: readonly Trade[];
  untold: readonly { market: MarketId; at: Time }[];
  /** Why no day can be added up, in a sentence. Then there are none here. */
  uncounted?: string;
  /** The newest of them. */
  lines: readonly Line[];
  more: boolean;
  gaps: readonly string[];
}
/**
 * One month on paper, in whole cents: `start` + `in` + `out` + `apart` + `trading` + `coins` + `funding` + `fees` + `rounding` + `corrected` + `unlisted` =
 * `end`.
 * What came in, went out or was paid is always what it was: the cents that rounding leaves over are never put on it. It begins at midnight UTC on the 1st and ends where the next one begins. Where nobody knows what was there then, `from` and `to` say which moment it is instead.
 * One that is over never changes.
 */
export interface Statement {
  id: string; // "2026-12"
  name: string; // "December 2026"
  from: Time;
  to: Time;
  /** The period isn't over. */
  running: boolean;
  start: Dec;
  in: Dec;
  out: Dec;
  /** The same as `Change.apart`. */
  apart?: Dec;
  trading: Dec;
  coins: Dec;
  /** What savings made, or lost. Left out: nothing. */
  savings?: Dec;
  funding: Dec;
  fees: Dec;
  /** What the rounding of the other lines leaves over, where no price has a part in it that could take it. Left out: nothing. */
  rounding?: Dec;
  /** What a later count found of the time before `from`. Left out: nothing. */
  corrected?: Dec;
  /** What lies there already, or is gone, and stands in no list yet, as for some seconds after a payment. Only in the month that runs. Left out: nothing. */
  unlisted?: Dec;
  end: Dec;
  /** What a reader has to know about these sums, such as a place they leave out. */
  note?: string;
}

/** What a tax form asks for. `booked` = `closed` + `funding` + `fees`; coins that were not sold and open trades are not in it. */
export interface Year {
  id: string; // "2026"
  running: boolean;
  closed: Dec;
  /** The same two as in `Sums`. */
  sold?: Dec;
  blind?: readonly string[];
  funding: Dec;
  fees: Dec;
  booked: Dec;
  won: number;
  lost: number;
}

export interface TaxAs {
  /** First in, first out, or the average of all that was held. */
  method: 'fifo' | 'average';
  /** "USD": in dollars alone. Any other: both, each amount at the rate of its day. */
  currency: string;
}

// ---------------------------------------------------------------- what it costs

export interface Rate {
  /** As a share of the value: "0.00045" is 0.045 %. The exchange's part and ours, always apart. */
  exchange: Dec;
  ours: Dec;
}
export interface Fees {
  /** What this person pays, for each kind of market that costs something else. */
  trading: readonly { name: string; markets: readonly MarketId[]; now: Rate; waits: Rate }[];
  /** How much less an order in futures pays that can only wait (post only). Absent: no less. */
  postOnly?: Dec;
  /** What counts for a lower rate, and the next step down. */
  volume: Dec | null;
  next: { volume: Dec; now: Rate; waits: Rate } | null;
  /** The most of our part this person agreed to. Null: they haven't agreed yet. */
  agreed: Dec | null;
  /** What the exchange takes for sending dollars out of trading, for somebody whose own ways of moving money can't be read yet. */
  leaving?: Dec;
}

/** What changes for somebody who names us as the one who brought them to the exchange, as shares of the exchange's own fees. */
export interface Referral {
  /** Theirs: so much less they pay. */
  takesOff: Dec;
  /** Ours: so much of what they pay there comes to us. */
  bringsUs: Dec;
}

// ---------------------------------------------------------------- the money part of the plug

/**
 * Selling a coin that lies in the wallet. The dollars land in the wallet too, and nothing touches the trading account.
 * The price is the one the coin counts with everywhere else, less the exchange's fee.
 */
export interface SaleAsk {
  asset: string;
  amount: Dec | 'all';
}
export interface Sale {
  asset: string;
  /** What lies there to be sold, and what is asked of it. Null: no amount was understood. */
  have: Dec;
  amount: Dec | null;
  price: Dec | null;
  value: Dec | null;
  fee: Dec | null;
  gets: Dec | null;
  /** What stays: of the coin, and the dollars in the wallet before and after. */
  left: Dec | null;
  dollars: { before: Dec; after: Dec } | null;
  /** Why it can't be reviewed. */
  problem: string | null;
}
export interface SaleReviewed {
  readonly id: string;
  readonly ask: SaleAsk;
  readonly sale: Sale;
  readonly words: string;
  readonly until: Time;
  readonly changed?: readonly string[];
}
export type SaleOutcome = { result: 'accepted'; sale: Sale; at: Time } | { result: 'refused'; words: string };

export interface Money {
  sale?: { look(ask: SaleAsk): Sale; review(ask: SaleAsk): Promise<SaleReviewed | Refused>; send(r: SaleReviewed): Promise<SaleOutcome> };
  places: Live<readonly Place[]>;
  pieces?: Live<readonly Piece[]>;
  /** The sum of `Place.mayLeave`, without what lies beside a copied account (`Place.aside`). */
  mayLeave: Live<Dec>;
  /** What is missing of the open wallet, its trading account and what belongs to no wallet: whoever trades or pays goes by this. */
  gaps: Live<readonly Gap[]>;
  /** What is missing of `account.everything`: the same, and what couldn't be read of their other wallets. Left out: `gaps` is all of it. */
  missing?: Live<readonly Gap[]>;
  /** Their other wallets, where something lies in one or it couldn't be read. Left out: nobody asks. */
  elsewhere?: Live<readonly Elsewhere[]>;
  ways: Live<readonly Way[]>;
  /**
   * Who put the coin into the wallet that pays its network's fees. `us`: all of it came from INTAFACED. `unknown`: nobody can say it now. Null: it, or some of
   * it, came another way. Left out: nobody asks.
   */
  feeCoinFrom?: Live<'us' | 'unknown' | null>;
  /** Open ones first, then the newest. */
  moves: Live<readonly Move[]>;
  /** Those of them that came into trading or left it, without waiting for years of trades. Known only while no list behind them is missing. */
  crossed?: Live<readonly Move[]>;
  move(id: string): Live<Move | null>;
  /** Everybody they sent money to, the last one first, then those they only named: `times` 0 and `lastSent` null. */
  people: Live<readonly Somebody[]>;
  /** What this person calls somebody, for themselves alone. An empty name takes it away. The review still says the whole address. */
  name?(address: string, name: string): Promise<{ ok: true } | Refused>;

  /** Why nothing can go to that address, as soon as it is read and before anybody says how much. Null: nothing speaks against it. */
  refusesTo?: Live<(to: string) => string | null>;
  preview(draft: MoneyDraft): MoneyPreview;
  /** Reads everything again, checks every rule and the address, and fixes the result for the person to see. */
  review(draft: MoneyDraft): Promise<MoneyReviewed | Refused>;
  /** Sending the same review twice is one move. A move with the same end and amount as one that is `asking` is refused (`held`). */
  send(reviewed: MoneyReviewed, given?: MoneyGiven): Promise<MoneyOutcome>;
  /**
   * Answers what a move `needs`. It confirms no new figures: all of them stood in the review. `stop` calls back a move
   * that hasn't left (`canStop`). A wrong code is refused and nothing moves.
   */
  reply(move: string, reply: Reply): Promise<{ ok: true } | Refused>;

  results(range: Range): Live<Results>;
  /**
   * Every day of the range from the first to today, also those without a booking. All are whole, the first too, while `results` of the same
   * range begins at this very hour of it: that is all they can differ in.
   */
  days?(range: Range, by?: 'day' | 'week' | 'month'): Live<readonly Day[]>;
  /** Any fill on this account, including older trades and ones that are still open. */
  hasTraded?: Live<boolean>;
  /** Every trade that is over, newest first, as far back as the exchange lists them. `Plug.trades` has only those that began in the last seven days. */
  trades?: Live<readonly Trade[]>;
  /** Trades that ended in the same time and aren't in `trades`: the exchange no longer lists all of them, so nobody knows what they came to. The sums hold the part that is listed. */
  untold?: Live<readonly { market: MarketId; at: Time }[]>;
  /** There were trades older than all of these: the exchange lists only so many fills of an account. Left out: nobody says so. */
  cut?: Live<boolean>;
  /** The same ask gives the same live value, so call it as often as you draw. */
  activity(ask?: ActivityAsk): Live<Activity> & { older(): Promise<boolean> };
  /** Free USDC for the given UTC day. Its balance at midnight is read independently. */
  cashDay?(day: string): Live<import('./cash-day.ts').CashDay | import('./cash-day.ts').CashMoves>;
  statements: Live<readonly Statement[]>; // newest first
  /** A hidden Money room can draw months already loaded by another view without asking for the statement file. */
  preparedStatements?: Live<readonly Statement[]>;
  /** The same for whole calendar years, for a tax form. Its file has every closed trade of the year. */
  years?: Live<readonly Year[]>;
  /** How a year's file is made, kept with the person: which coins count as sold first, and the currency beside the dollar. */
  taxAs?: Live<TaxAs> & { set(next: TaxAs): void };
  /** A statement or an activity list as a file for the person. */
  file(
    of:
      | { statement: string }
      | { year: string }
      | { activity: ActivityAsk }
      /** These closed trades and no others, with what the person wrote on them. `gaps`: what the list on their screen leaves out, in its own words. */
      | { trades: readonly TradeOnPaper[]; gaps: readonly string[] },
  ): Promise<{ name: string; type: string; text: string } | Refused>;
  fees: Live<Fees>;
  /** What to ask them, once. Null: nothing. They have no money there yet, somebody was named already, or we have no referral. */
  referral?: Live<Referral | null>;
  /** Their yes. Nothing else ever names us. */
  refer?(): Promise<Refused | null>;

  /** Practice only: makes something happen, so that a room can be seen with life in it. */
  pretend?(what: 'deposit' | 'small deposit' | 'next fails' | 'next is lost' | 'next is late' | 'a gap'): Promise<void>;
}
