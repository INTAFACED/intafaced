import type { Amount } from '@intafaced/ledger-client/money';

export type AccountReaderErrorCode = 'refused' | 'busy' | 'down' | 'closed' | 'unreadable';

export class AccountReaderError extends Error {
  constructor(
    readonly code: AccountReaderErrorCode,
    detail: string,
  ) {
    super(detail);
    this.name = 'AccountReaderError';
  }
}

export interface PublicPosition {
  readonly coin: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  /** What it is worth at the exchange's mark price. */
  readonly value: Amount;
  readonly profit: Amount;
  /** The money behind it: its own, or its part of what all positions share. */
  readonly margin: Amount;
  readonly marginOwn: boolean;
  readonly leverage: number;
  /** Null: the exchange shows none. */
  readonly forcedClose: Amount | null;
}

/** One of the exchange's market lists. `list` is empty for its own. */
export interface PublicPlace {
  readonly list: string;
  /** Money that all shared positions of this list stand on, open profit included. */
  readonly equity: Amount;
  readonly positions: readonly PublicPosition[];
}

export interface PublicOrder {
  readonly id: string;
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target' | 'unknown';
  /** 0 when it closes the whole position, whatever its size is then. Of an unknown kind, 0 says nothing. */
  readonly size: Amount;
  /** The worst price it takes. */
  readonly price: Amount;
  /** At which price it wakes up. Null: it stands in the book already. */
  readonly trigger: Amount | null;
  /** False: it trades at the market when it wakes up. */
  readonly triggersLimit: boolean;
  readonly closesOnly: boolean;
  readonly placedAtMs: number;
}

/** An order the exchange works off piece by piece. */
export interface PublicSlicedOrder {
  readonly id: string;
  readonly coin: string;
  readonly closesOnly: boolean;
  /** Which way it trades, and the most it can still do. Absent: nobody said. */
  readonly rest?: { readonly side: 'buy' | 'sell'; readonly size: Amount };
}

export interface PublicFill {
  readonly id: string;
  readonly orderId: string;
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly price: Amount;
  readonly size: Amount;
  /** The position before this fill; below 0 for a short. */
  readonly before: Amount;
  readonly result: Amount;
  readonly fee: Amount;
  /** True when the exchange closed this account's own position by force. */
  readonly forced: boolean;
  readonly atMs: number;
}

export type PublicRole = 'person' | 'vault' | 'sub-account' | 'trading key' | 'never traded' | 'unknown';
export type PublicMarginMode = 'by list' | 'one for all' | 'portfolio' | 'unknown';

/** What is known about an account besides its positions. Null: not read, or not lately. It is never a guess. */
export interface PublicTerms {
  readonly role: PublicRole | null;
  readonly marginMode: PublicMarginMode | null;
  /** Programs that may trade this account. */
  readonly tradingKeys: readonly { readonly id: string; readonly name: string; readonly untilMs: number | null }[] | null;
  /** All dollars beside the positions, open profit included. */
  readonly dollars: Amount | null;
  /** What was borrowed against coins, in dollars. */
  readonly loans: Amount | null;
  /** Sub-accounts that hold money or a position. */
  readonly subAccountsInUse: number | null;
  /** Markets with an open position that take no new one now. */
  readonly fullMarkets: readonly string[] | null;
}

export interface PublicAccount {
  readonly atMs: number;
  readonly places: readonly PublicPlace[];
  readonly orders: readonly PublicOrder[];
  readonly slicedOrders: readonly PublicSlicedOrder[];
  /** When the dollars in `terms` were read. A withdrawal doesn't show anywhere else. */
  readonly dollarsAtMs: number | null;
  readonly terms: PublicTerms;
}

/** `changed`: something was traded, and the orders are being read again. */
export type PublicAway = 'no connection' | 'unreadable' | 'changed';

export interface PublicAccountEvents {
  /** The whole account, as the exchange shows it now. It comes again with every change. */
  onAccount(account: PublicAccount): void;
  /** From now on nothing may be shown as current, until the next `onAccount`. */
  onAway(why: PublicAway): void;
  /** The newest trades, oldest first. Without it, a coin that was bought is only noticed with the next reading of the dollars. */
  onFills?(fills: readonly PublicFill[]): void;
}

export interface PublicPrice {
  readonly coin: string;
  readonly mark: Amount;
  readonly oracle: Amount;
  /** For one hour, as a share of the position. */
  readonly funding: Amount;
  /** The mark price a day earlier. Null: there was none. */
  readonly dayBefore: Amount | null;
  readonly atMs: number;
}

export interface PublicCandle {
  readonly openMs: number;
  readonly open: Amount;
  readonly high: Amount;
  readonly low: Amount;
  readonly close: Amount;
}

export interface PublicBook {
  readonly coin: string;
  readonly atMs: number;
  readonly bids: readonly { readonly price: Amount; readonly size: Amount }[];
  readonly asks: readonly { readonly price: Amount; readonly size: Amount }[];
}

export interface PublicMarket {
  readonly coin: string;
  readonly sizeDecimals: number;
  /** From which value on which leverage is the most, the smallest value first. */
  readonly steps: readonly { readonly from: Amount; readonly maxLeverage: number }[];
  readonly ownMarginOnly: boolean;
  /** What a trade at the market costs an ordinary account, as a share of its value. */
  readonly takerRate: Amount;
}

/** What a market that somebody else runs is about. Coins have none, and neither has one the exchange says nothing about. */
export type PublicMarketKind = 'stock' | 'index' | 'commodity' | 'currency';
