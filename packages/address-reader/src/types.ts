import type { Amount } from '@intafaced/ledger-client/money';

export type AddressReaderErrorCode = 'refused' | 'down' | 'unreadable' | 'closed';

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
}

export interface RealCoin {
  readonly token: number;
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
  readonly sliced: readonly RealSlicedOrder[];
  /** For the markets that have an order and no position. */
  readonly leverage: ReadonlyMap<string, RealLeverage>;
  /** The exchange's own time of this moment. */
  readonly atMs: number;
  /** False: two readings never agreed, because the account was trading. This is the last of them. */
  readonly steady: boolean;
}

export interface RealCoins {
  /** Dollars for one of each token. A token without a price is not there. */
  readonly prices: ReadonlyMap<number, Amount>;
  readonly pairs: ReadonlyMap<string, { readonly token: number; readonly paidIn: number }>;
}

/** `of`: whose account a trading key trades for. */
export type RealRole = { readonly is: 'account' | 'never used' } | { readonly is: 'trading key'; readonly of: string };

/** Another account of the same person, with money and trades of its own. */
export interface RealSubAccount {
  readonly name: string;
  readonly address: string;
}

/** How this reader takes its part of what one internet address may ask. It is counted together with the prices everybody uses. */
export interface Allowance {
  /** Waits until this much more may be asked. */
  room(weight: number, turn: 'person' | 'later'): Promise<void>;
  /** The exchange said that it was asked too often. */
  held(ms: number): void;
}
