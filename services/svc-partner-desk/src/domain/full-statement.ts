import type { StatementResult } from '@intafaced/partner-desk-contract';

/**
 * A statement as this service works it out and keeps it: with every trade in full, because that is what it is proven by. It never leaves the
 * service. What the leader gets is made from it in `for-leader.ts`.
 *
 * These are types and not interfaces, because the whole of it is stored as JSON.
 */
export type Totals = { orders: number; volume: string; feeCharged: string; earned: string };

/** Money that came without a trade, or a trade without its money. */
type Difference = {
  kind: 'more' | 'less';
  amount: string;
  /** Between the last reading of the total that fitted and the first one from which it is certain. */
  after: string;
  by: string;
  /** All trades of this desk in that time, with what this address should have got. Which of them it was, the total does not say. */
  trades: { tradeId: string; orderId: string; at: string; coin: string; amount: string }[];
  /** How many trades of other desks that pay the same address were in that time. */
  tradesOfOtherDesks: number;
};

/** An order of which trades are missing, as far as anybody can tell: the size Hyperliquid names, and what its listed trades add up to. */
type IncompleteOrder = { orderId: string; coin: string; venueSize: string; listedSize: string; at: string };

export type Check = {
  result: StatementResult;
  reason: string;
  from: string | null;
  to: string | null;
  /** The comparison with the venue goes from one reading of its total to another, so its sums can reach beyond the period. */
  earned: string;
  earnedFromOtherDesks: string;
  creditedByVenue: string | null;
  difference: string | null;
  /** What changed between the trades and the total in this period. Empty when they agree. */
  differences: Difference[];
  /** After a difference: what can be done now. Null: nothing. */
  next: string | null;
  /** At some time this address got money that no trade here explains, so a missing payment could be covered. Null: an old version does not say. */
  othersPaid: boolean | null;
  /** How often Hyperliquid's total was read in this period. */
  readings: number;
};

export type FullStatement = {
  deskId: string;
  period: string;
  from: string;
  to: string;
  state: 'open' | 'closed';
  /** A closed statement that turned out wrong gets a new version. The old ones stay readable. */
  version: number;
  versions: { version: number; result: StatementResult; closedAt: string }[];
  result: StatementResult;
  meaning: string;
  totals: Totals;
  intafaced: string;
  recipients: { address: string; earned: string; check: Check }[];
  fills: {
    at: string;
    account: string;
    orderId: string;
    splitVersion: number;
    coin: string;
    side: 'buy' | 'sell';
    tradeId: string;
    price: string;
    size: string;
    appFee: string;
    shares: { address: string; role: 'recipient' | 'intafaced'; amount: string }[];
  }[];
  /** Orders the venue says are filled further than the fills read so far. */
  ordersWithFillsToCome: number;
  /**
   * Orders for which Hyperliquid named a larger size than its trades add up to: reduce-only ones after an hour, all others after a day.
   * By account; `since` is when the oldest of them was made, and `named` holds each one with both sizes. They only stand in the periods in
   * which the trades can have been. They do not hold `venue_read_at` back, so for these accounts a trade between `since` and then can be missing.
   */
  unsureOrders: { account: string; orders: number; since: string; named: IncompleteOrder[] }[] | null;
  /**
   * The same for orders of other desks that pay one of these addresses: their money can hide a payment that is missing here. The account and
   * the order are only named when that desk is of the same leader.
   */
  unsureOrdersOfOtherDesks:
    (Omit<IncompleteOrder, 'orderId'> & { address: string; account: string | null; orderId: string | null })[] | null;
  /**
   * How many orders miss trades for good: Hyperliquid names a larger size for them than it lists, and more happened in one millisecond than
   * it hands out. While it is above zero the statement is not complete and is not closed.
   */
  ordersMissingTrades: number | null;
  /** How many orders were sent and are called not placed, but are still searched for a few more times. Until that is over it is not closed. */
  ordersNeverShown: number | null;
  /**
   * Orders that no list of Hyperliquid shows and that all the same cannot be ruled out: they can be among more trades in one millisecond
   * than it hands out, or what it says about the account does not exclude them. A day waits 24 hours after its end for them. Then it closes,
   * and they stand here as an exception. The account and the order are only named when it is one of this desk.
   */
  ordersNotRuledOut: { orderId: string | null; account: string | null; coin: string; size: string; at: string }[] | null;
  /** Orders that reached the venue without the agreed app fee. */
  ordersWithoutAgreedFee: { orderId: string; account: string; volume: string; agreedFee: string; chargedFee: string }[];
  /** True: Hyperliquid answered. False: it could not be reached in full, so this is what was known before. Null: it was not asked. */
  venue_reached: boolean | null;
  /**
   * Why `venue_reached` is false. `not_reachable`: Hyperliquid gave no usable answer, or asked us to wait. `no_room`: it can be reached, but
   * this service has used up its share of the requests for now.
   */
  venue_missed: 'not_reachable' | 'no_room' | null;
  /** `now`: asked for this answer. `stored`: asked a moment ago, see `venue_read_at`. `not_asked`: a correction from what we had. */
  venue_asked: 'now' | 'stored' | 'not_asked' | null;
  /**
   * Every trade of this desk that carries a time up to this moment is in this statement. On the venue's clock. It lies some minutes
   * back: further than an answer of the venue can be old, and two looks at the lists agree on it. Null: that cannot be said yet.
   * It stays before an order that was signed and of which nobody knows whether Hyperliquid has it, until that is cleared up. When it is not,
   * that ends 24 hours after its day, and `ordersNotRuledOut` names the order.
   * It rests on this: no server of Hyperliquid answers with something older than five minutes. If one stands still for longer, this can
   * lie after a trade that is missing here, and a day can close with too few trades until that server goes on. Then the day gets a new
   * version. See also `unsureOrders`.
   */
  venue_read_at: string | null;
  /** Anything that makes this statement less than certain, in words. */
  warnings: string[];
};
