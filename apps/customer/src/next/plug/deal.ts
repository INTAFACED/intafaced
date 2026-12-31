/**
 * One trade as one page: everything between flat and flat in one market, from the press that opens it. The same trade has one address on the Mac,
 * on the desk and on the phone, while its order is on the way, while it is open, after a reload and once it is over.
 */
import type { Dec, MarketId, OrderRecord, Side, Time } from '../plug';

/** How far something that was asked for has come. */
export type DealState =
  /** The exchange did it, or it stands there now. */
  | 'done'
  /** It rests there and waits for its price. */
  | 'waits'
  /** It filled, and what of it is still being read. */
  | 'reads'
  /** It was sent and nobody knows yet whether it arrived. We are asking. */
  | 'unanswered'
  /** The exchange or our own service turned it down: `why`. */
  | 'refused'
  /** Taken away before all of it filled. */
  | 'cancelled'
  /** It went out and bought or sold nothing. */
  | 'nothing'
  /** The exchange doesn't list it any more, so nobody can say. */
  | 'unknown';

interface Common {
  id: string;
  at: Time;
  state: DealState;
  why?: string;
}
/** What was asked for. `size` null: all of it, whatever it is by then. `price` null: at the market. */
export interface DealAsk {
  remaining?: Dec;
  /** The same as `OrderRecord.cutTo`. */
  cutTo?: Dec;
  size: Dec | null;
  price: Dec | null;
  /** Only the exchange's list tells of it, and that doesn't say whether a stop or a target went with it: null is then not known, and not none. */
  readonly partly?: true;
}
/** An order that opened it, made it larger or smaller, or closed it. `at` is when it first filled, and of one that filled nothing when it was sent. */
export interface DealOrder extends Common {
  what: 'order';
  side: 'buy' | 'sell';
  /** Absent: the exchange doesn't list the order any more, so only what filled is known. */
  asked?: DealAsk;
  /** When it was sent. Absent: not known. */
  sentAt?: Time;
  did: 'opened' | 'added' | 'made smaller' | 'closed' | null;
  /** What it was that sent it. `unknown`: the exchange doesn't say any more. */
  by: 'hand' | 'stop' | 'target' | 'liquidation' | 'unknown';
  /** What filled, at what price on average, in how many parts, and when the last of them did. */
  size: Dec;
  price: Dec | null;
  parts: number;
  last: Time;
  fee: Dec;
  /** What this order made by closing, its fee paid: the same as `OrderRecord.brings`. Null: it closed nothing, or nobody can say. */
  brings: Dec | null;
  /** What was open once it had filled. */
  left: Dec | null;
}
/** A stop or a target that was set, moved (`from` and `to`) or taken away (`to` null). */
export interface DealExit extends Common {
  what: 'stop' | 'target';
  from: Dec | null;
  to: Dec | null;
  /** Only when it closes a part of what was open then. */
  covers?: Dec;
}
export type DealStep =
  | DealOrder
  | DealExit
  | (Common & { what: 'leverage'; leverage: Dec; marginMode: 'cross' | 'isolated' })
  /** Money put to its margin, or taken out of it (below zero). */
  | (Common & { what: 'margin'; amount: Dec })
  /** What the engine knows in words alone: something that never left this device, or an order it is still asking about. */
  | (Common & { what: 'words'; words: string });

export interface Deal {
  /** Its own address, `/deal/<market>/<id>`: the id of the order that opened it, and where that opened two trades, its first fill. */
  id: string;
  market: MarketId;
  /** Null: only an order without an answer is known, and not yet which way it went. */
  side: Side | null;
  /** `sent`: its first order has no answer yet. `waits`: that one waits for its price. `nothing`: it never became a trade. */
  is: 'sent' | 'waits' | 'open' | 'closed' | 'nothing';
  openedAt: Time | null;
  closedAt: Time | null;
  /** What opened it. Absent: not known any more. */
  asked?: DealAsk & { kind: 'market' | 'limit'; stop: Dec | null; target: Dec | null; leverage: Dec | null; at: Time };
  /** Everything that was bought (of a short: sold) for it, like `Trade.size`, and what of it is open now. */
  size: Dec;
  open: Dec;
  entry: Dec | null;
  exit: Dec | null;
  /**
   * What was closed so far made by its price alone, every fee, and the funding (below zero was paid): `made` plus any collateral adjustment, less `fees` plus `funding` is `net`.
   * Of one that is over, `net` is `Trade.result`. Of one that is open it leaves out what is still open. `funding` and `net` null: what it paid in
   * funding can't be told from another trade's of the same day, so nobody can say. The result before funding is still exact.
   */
  made: Dec;
  settlementAdjustment?: Dec;
  fees: Dec;
  funding: Dec | null;
  net: Dec | null;
  /** The oldest first. */
  steps: readonly DealStep[];
  /** Every single fill, for the chart. */
  fills: readonly { id: string; at: Time; price: Dec; size: Dec; adds: boolean }[];
  /** Something was sent that has no answer yet. */
  asks: boolean;
  /** What this page can't tell, in plain words. Empty: it tells all of it. */
  gaps: readonly string[];
}
export type DealOf = Pick<OrderRecord, 'market'> & { id: string | null };
