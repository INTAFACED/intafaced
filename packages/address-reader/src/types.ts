import type { Amount } from '@intafaced/ledger-client/money';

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
  /** The newest end of both lists of its trades. Without it they didn't come with the account. */
  readonly newest?: RealTrades;
  /** The newest hours in which its positions paid or got funding. Without it they didn't come with the account. */
  readonly paid?: RealLines<RealFunding>;
}

export interface RealCoins {
  /** Dollars for one of each token, a side of a prediction market too. A token without a price is not there. */
  readonly prices: ReadonlyMap<number, Amount>;
  readonly pairs: ReadonlyMap<string, { readonly token: number; readonly paidIn: number }>;
  /** The number of a token by its name, which is all that a list of moves tells. Anybody may take a name: null where two tokens have it. */
  readonly named: ReadonlyMap<string, number | null>;
}

/** `of`: whose account a trading key trades for. */
export type RealRole = { readonly is: 'account' | 'never used' } | { readonly is: 'trading key'; readonly of: string };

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

/** The exchange's record of an account over time, the oldest first. `futures`: what trading futures alone made, funding and fees in it. */
export interface RealRecord {
  readonly now: RealTotal;
  readonly points: readonly RealPoint[];
  readonly futures: readonly Omit<RealPoint, 'worth'>[];
}

/** The oldest line first. `fromMs`: from here on nothing is missing. Null: there never was more. */
export interface RealLines<T> {
  readonly fromMs: number | null;
  readonly lines: readonly T[];
}

/** The two lists an account's trades stand in. What an order that is worked off in slices traded has a list of its own. */
export interface RealTrades {
  readonly fills: RealLines<RealFill>;
  readonly slices: RealLines<RealFill>;
}

/** For whoever has the newest trades already and waits for the others. */
export interface FillsOptions extends ReadOptions {
  /** They came with the account. A list that is known to be whole isn't asked for again. */
  readonly newest?: RealTrades | undefined;
  /**
   * The lists come one after the other. This hears what is known with the first of them, and says how the second one is asked for. Of trades that were
   * read a moment ago it hears before each list that is asked for after all.
   */
  readonly next?: (soFar: RealLines<RealFill>) => 'person' | 'past';
}

/** Per-call cancellation and timeout controls. */
export interface ReadOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

/** How this reader takes its part of what one internet address may ask. It is counted together with the prices everybody uses. */
export interface Allowance {
  /** Waits until this much more may be asked. `first`: every account needs it, so it is asked once for all of them and waits behind none. */
  room(weight: number, turn: 'first' | 'person' | 'past' | 'replay', signal?: AbortSignal): Promise<void>;
  /** What was asked turned out to cost this much more. It is spent already: it counts at once, and whoever asks next waits for it. */
  spent(weight: number, turn: 'first' | 'person' | 'past' | 'replay'): void;
  /** The exchange said that it was asked too often. */
  held(ms: number): void;
  /** Waits until the open line has room for one more account. `past`: nobody waits for it, so it leaves room for everybody who does. */
  quiet(turn: 'person' | 'past', signal?: AbortSignal): Promise<void>;
  /** So many messages went over the open line. The exchange counts them for the whole internet address. */
  said(messages: number): void;
}
