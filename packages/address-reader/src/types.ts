import type { Amount } from '@intafaced/ledger-client/money';
import type { Json } from '@intafaced/venue-hyperliquid/wire-json';

export type AddressReaderErrorCode = 'refused' | 'down' | 'unreadable' | 'closed' | 'aborted';

/** What it says never holds the address: these words may stand in a log. */
export class AddressReaderError extends Error {
  constructor(
    readonly code: AddressReaderErrorCode,
    detail: string,
  ) {
    super(detail);
    this.name = 'AddressReaderError';
  }
}

/**
 * How the exchange keeps an account's dollars: each market list has its own, or all of them and the coins stand together, with loans
 * against the coins in the last case.
 */
export type RealMoney = 'by list' | 'together' | 'with loans';

export interface RealPosition {
  readonly coin: string;
  /** Below zero for a short, as is `value`. */
  readonly size: Amount;
  readonly value: Amount;
  readonly profit: Amount;
  /** External: the average price it got in at, as the exchange prints it. Worked out from `value` and `profit` it can lie one step beside that. */
  readonly entry?: Amount;
  /** External: the price at which the exchange closes it by force. Null: at no price. Absent: it didn't say. */
  readonly liquidation?: Amount | null;
  /** The money behind it with its profit: its own when `isolated`, else its part of what all positions share. */
  readonly margin: Amount;
  readonly isolated: boolean;
  readonly leverage: number;
}

/** One of the exchange's market lists. Its own has no name. */
export interface RealList {
  readonly list: string;
  /** The token its positions are paid in. */
  readonly token: number;
  /** All the money of this list, open profit included. It says something only when money stands `by list`. */
  readonly worth: Amount;
  readonly positions: readonly RealPosition[];
  /** The exchange's own timestamp for this list's snapshot when read directly. */
  readonly atMs?: number;
}

export interface RealCoin {
  /** The exchange's own number of it. Null: it gives none, so nobody knows what this is or what it is worth. */
  readonly token: number | null;
  readonly name: string;
  /** Below zero when it is owed. The open profit of positions paid in it is inside, unless money stands `by list`. */
  readonly total: Amount;
}

/** What an account lent at the exchange less what it owes there, of one token. Below zero: it owes more. */
export interface RealLoan {
  readonly token: number;
  readonly total: Amount;
}

export interface RealOrder {
  readonly id: string;
  /** A coin itself is traded in a pair, whose name `RealCoins.pairs` knows. */
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target' | 'unknown';
  /** False: it trades at the market when its trigger is reached, down to `price`. */
  readonly limit: boolean;
  readonly price: Amount;
  readonly trigger: Amount | null;
  /** What still waits. Zero with `wholePosition`: it closes whatever the position is then. */
  readonly size: Amount;
  readonly wholePosition: boolean;
  readonly closesOnly: boolean;
  readonly placedAtMs: number;
  /** The entry it waits behind. */
  readonly behind: string | null;
}

/** An order as the exchange last told of it, whether it still stands or not. `size`: what it had left then. */
export interface RealPastOrder extends RealOrder {
  /** What it was for when it was placed. Zero with `wholePosition`. */
  readonly sent: Amount;
  /** When its trigger was reached: from then on it is an order like any other. Null: it never was, or it has none. */
  readonly firedAtMs: number | null;
  /** Null: it still stands. */
  readonly endedAtMs: number | null;
}

/** An order the exchange works off piece by piece. */
export interface RealSlicedOrder {
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly left: Amount;
}

export interface RealLeverage {
  readonly leverage: number;
  readonly isolated: boolean;
}

export interface RealAccount {
  readonly money: RealMoney;
  readonly lists: readonly RealList[];
  readonly coins: readonly RealCoin[];
  readonly orders: readonly RealOrder[];
  /** The exchange named as many orders as it ever names at once. There may be more, and nobody knows which: a stop could be among them. */
  readonly ordersCut: boolean;
  readonly sliced: readonly RealSlicedOrder[];
  /** For the markets that have an order and no position. */
  readonly leverage: ReadonlyMap<string, RealLeverage>;
  /** The exchange's own time of this moment. */
  readonly atMs: number;
  /** False: two readings never agreed, because the account was trading. This is the last of them. */
  readonly steady: boolean;
}

export interface RealCoins {
  /** Dollars for one of each token, a side of a prediction market too. A token without a price is not there. */
  readonly prices: ReadonlyMap<number, Amount>;
  readonly pairs: ReadonlyMap<string, { readonly token: number; readonly paidIn: number }>;
  /** The number of a token by its name, which is all that a list of moves tells. Anybody may take a name: null where two tokens have it. */
  readonly named: ReadonlyMap<string, number | null>;
}

/** `of`: whose account a trading key trades for. A vault holds the money of many people, and a sub-account is one of several of the same person. */
export type RealRole =
  { readonly is: 'account' | 'sub-account' | 'vault' | 'never used' } | { readonly is: 'trading key'; readonly of: string };

/** Another account of the same person, with money and trades of its own. */
export interface RealSubAccount {
  readonly name: string;
  readonly address: string;
}

/** One order that was filled, or a part of it. */
export interface RealFill {
  readonly id: string;
  readonly orderId: string;
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly price: Amount;
  readonly size: Amount;
  /** What was held before it, below zero for a short. */
  readonly before: Amount;
  /** What it made without fees. Null: it closed nothing. */
  readonly made: Amount | null;
  readonly taker: boolean;
  /** All fees together, in `feeCoin`. Below zero: it was paid for. */
  readonly fee: Amount;
  readonly feeCoin: string;
  /** The exchange closed the position of this address by force with it. */
  readonly liquidates: boolean;
  readonly atMs: number;
}

/** What holding a position cost or brought. The exchange sums older ones up to a day each. */
export interface RealFunding {
  readonly coin: string;
  /** Below zero for a short. */
  readonly size: Amount;
  readonly rate: Amount;
  /** Below zero: it was paid. */
  readonly amount: Amount;
  readonly atMs: number;
  /** Number of hourly funding settlements summed into this UTC-day row (`>= 2`). Absent on single-hour rows. */
  readonly samples?: number;
}

/** What came to the account or left it without a trade. */
export interface RealMove {
  readonly id: string;
  /** `staking`: between the account and what it staked. `vault` and `sub_account`: money of the same person that lies apart. */
  readonly what: 'deposit' | 'withdrawal' | 'transfer' | 'sub_account' | 'vault' | 'staking';
  /** The exchange's name of the coin. */
  readonly coin: string;
  /** Below zero: it left. The fee is beside it. */
  readonly amount: Amount;
  readonly fee: Amount;
  readonly feeCoin: string;
  /** What it changed of what the exchange counts for the address, in dollars. Zero for what it counts on both sides. */
  readonly worth: Amount;
  /** The address at the other end. Null: the exchange doesn't say it, or there is none. */
  readonly other: string | null;
  /** When the exchange listed it. A withdrawal has left some minutes before. */
  readonly atMs: number;
}

/**
 * One non-trade ledger update expressed as its exact USDC effect on margin-backing cash.
 * Null delta means the move's margin effect is unknown or ambiguous (for example a backstop liquidation or an unrecognised type).
 */
export interface RealMarginMove {
  readonly id: string;
  readonly atMs: number;
  /** For withdrawals, the signed departure time (`<= atMs`) when published by the exchange. */
  readonly leftAtMs?: number;
  readonly kind: string;
  /** Exact USDC effect on main perp (`""`) when the account keeps money `by list`. */
  readonly perpDelta: Amount | null;
  /** Exact USDC effect on shared USDC when the account keeps money `together`. */
  readonly unifiedDelta: Amount | null;
  /** For `send` touching named builder dexes (e.g. `xyz`), exact USDC effect per dex when `by list`. */
  readonly dexDeltas?: Readonly<Record<string, Amount>>;
}

/** What an account that is followed holds this moment, with every trade in it that the exchange has told of since. */
export interface RealNow {
  readonly atMs: number;
  readonly money: RealMoney;
  /** Of all market lists together. */
  readonly worth: Amount;
  /** Both are below zero for a short. */
  readonly open: readonly { readonly coin: string; readonly size: Amount; readonly price: Amount }[];
  readonly coins: readonly RealCoin[];
}

/** What the exchange counted for the address at one moment, vaults and staking too. `made` counts up to now, so it ends at zero. */
export interface RealPoint {
  readonly atMs: number;
  readonly worth: Amount;
  readonly made: Amount;
}

/**
 * What the exchange counts for the address right now. `worth`: all of it, with what stands in vaults and in staking. `futures`: what trading
 * futures ever made, funding and fees in it, so two of them tell what was made in between.
 */
export interface RealTotal {
  readonly worth: Amount;
  readonly futures: Amount;
}

/**
 * The exchange's record of an account over time, the oldest first. `futures`: what trading futures alone made, funding and
 * fees in it, and as its `worth` the money in the futures part, where the record tells it. Where all dollars stand together that is only what is set
 * aside for open positions.
 */
export interface RealRecord {
  readonly now: RealTotal;
  readonly points: readonly RealPoint[];
  readonly futures: readonly (Omit<RealPoint, 'worth'> & Partial<Pick<RealPoint, 'worth'>>)[];
}

/** The oldest line first. `fromMs`: from here on nothing is missing. Null: there never was more. */
export interface RealLines<T> {
  readonly fromMs: number | null;
  readonly lines: readonly T[];
}

/** Per-call cancellation and timeout controls. */
export interface ReadOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /** Whoever reads in many questions and may be stopped in the middle keeps the answers here: a question it knows isn't asked again. */
  readonly once?: (question: string, ask: () => Promise<Json>) => Promise<Json>;
}

/** How this reader takes its part of what one internet address may ask. It is counted together with the prices everybody uses. */
export interface Allowance {
  /** Waits until this much more may be asked. `first`: every account needs it, so it is asked once for all of them and waits behind none.
   * It may answer with a way to give back what wasn't needed. */
  room(
    weight: number,
    turn: 'first' | 'person' | 'past' | 'replay' | 'follow' | 'ahead',
    signal?: AbortSignal,
  ): Promise<((unused: number) => void) | undefined | void>;
  /** The exchange said that it was asked too often. */
  held(ms: number): void;
}
