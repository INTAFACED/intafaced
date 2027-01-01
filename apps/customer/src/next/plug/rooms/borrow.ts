/** Dollars borrowed on coins a person keeps: what there is, what it costs, and when the exchange would sell. */
import type { Dec, Live, Refused, Time } from '../../plug.ts';

/** One value that is always there. */
interface Store<T> {
  read(): T;
  watch(tell: () => void): () => void;
}

export interface BorrowCoin {
  readonly coin: string;
  /** What of it nothing holds, and what stands behind the loan. */
  readonly free: Dec;
  readonly behind: Dec;
  /** Null: not known right now. */
  readonly price: Dec | null;
  /** So many dollars more can be borrowed on it now. Null: nobody can say. */
  readonly room: Dec | null;
  /** When the exchange sells of it for the loan, it may pay so much less than its price, as a share of one. The most it can be. */
  readonly soldBelow: Dec;
  /** The exchange sells of the coins once the debt is more than this share of their worth, each coin counted at its own. */
  readonly sellsAt: Dec;
}
export interface BorrowNow {
  /** The dollar that is owed, by its name. */
  readonly asset: string;
  readonly owed: Dec;
  /** The interest so far. What a forced sale lost is not in it. */
  readonly cost: Dec;
  /** How often it changed so far, by a press or by a sale. Whoever presses says which one they read, so that one wish on two devices is done once. */
  readonly changes: number;
  /** By the exchange's clock: this loan, as it is now, stood there then. What was read of trading before that may not have it in it. */
  readonly since: Time;
  /** A year, as a share of one: "0.05" is 5%. Null: not known, and then nothing is lent. */
  readonly yearly: Dec | null;
  /** The most that is lent, as a share of the coin's worth, and the least at once. */
  readonly most: Dec;
  readonly least: Dec;
  readonly coins: readonly BorrowCoin[];
  /** `fall`: how far the coins have to fall until the exchange sells of them, as a share of one. `price`: where that is, with a single coin. */
  readonly sells: { readonly fall: Dec | null; readonly price: Dec | null } | null;
  /** Dollars in trading that can go out, and so can pay it back. Null: not known. */
  readonly mayLeave: Dec | null;
}
/** What was read by the person who presses. `behind`: exactly so much more of the coin stands behind it. */
export interface BorrowAsk {
  readonly amount: Dec;
  readonly coin: string;
  readonly behind: Dec;
  readonly changes: number;
}
/** What the exchange sold of the coins behind the loan at one moment, as Activity lists it. */
export interface BorrowSold {
  readonly at: Time;
  readonly coins: readonly { readonly coin: string; readonly amount: Dec }[];
  /** What is owed less for it. The coins can have been worth less than that. */
  readonly offLoan: Dec;
}
export interface BorrowPart {
  readonly owner: Store<string | null>;
  readonly now: Live<BorrowNow>;
  /** The newest such sale of the last week. Null: there was none. */
  readonly sold: Live<BorrowSold | null>;
  /** Something was signed and nobody knows yet what became of it. Until then nothing else is asked for. */
  readonly open: Store<{ readonly does: 'borrow' | 'repay'; readonly amount: Dec } | null>;
  /**
   * The most they want to owe altogether, so that a payment they can't cover may offer a loan. Null: it is off and none is offered, as for everybody at first.
   * It stays in this browser, like every yes. Each loan is signed by itself.
   */
  readonly toPay: { readonly most: Live<Dec | null>; /** False: the browser can't keep it. */ set(most: Dec | null): boolean };
  /** Null: it is done, and the exchange said so. */
  borrow(ask: BorrowAsk): Promise<Refused | null>;
  /** `all`: whatever is owed by then, the hour that is just over included. */
  repay(ask: { readonly amount: Dec | 'all'; readonly changes: number }): Promise<Refused | null>;
}
