/**
 * The house spot order's statuses and the one place that decides how they change.
 *
 * `ORDER_STATUSES` is the only spelling of the list: the TypeScript type and the `trade.order_status` enum in
 * `db/schema.ts` both read it. `decideSpotOrder` is pure (no I/O): given the status a row holds and what happened,
 * it answers the status the row moves to, or `null` when that event does not move a row in that status. Every
 * write of `trade.orders.status` in `spot/` takes its value from here; the SQL beside it keeps its own `WHERE status`
 * guard, which names the same "from" statuses the call passes in.
 */

export const ORDER_STATUSES = [
  'pending',
  'open',
  'filled',
  'cancelled',
  'rejected',
  'expired',
  'recovery_required',
  'hold_unknown',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * Whether each house order status is final: the book fills and releases nothing more of it. Spelled as the house book
 * spells them (`cancelled`); `recovery_required` and `hold_unknown` wait on an operator, so are not.
 */
export const ORDER_FINAL = {
  pending: false,
  open: false,
  filled: true,
  cancelled: true,
  rejected: true,
  expired: true,
  recovery_required: false,
  hold_unknown: false,
} as const satisfies Record<OrderStatus, boolean>;

/** A status read from a row as text, checked against the house book's own spellings. */
export function isOrderStatus(status: string): status is OrderStatus {
  return Object.hasOwn(ORDER_FINAL, status);
}

/** How a row is first written: a live order before its hold, or a row with no hold to wait for. */
const SPOT_ORDER_STARTS = ['live', 'paper', 'house_maker'] as const;
export type SpotOrderStart = (typeof SPOT_ORDER_STARTS)[number];

const START = {
  /** Written before the hold is posted, so a crash strands nothing (see `orderStatusEnum`). */
  live: 'pending',
  /** A paper-market order: no hold, nothing to wait for. */
  paper: 'open',
  /** The house market maker's resting leg, written when its fill is booked. */
  house_maker: 'open',
} as const satisfies Record<SpotOrderStart, OrderStatus>;

export const SPOT_ORDER_EVENTS = [
  /** The `order.hold` post's reply was lost: the row waits until `order.hold:<orderId>` is read back. */
  'hold_reply_lost',
  /** The hold is booked: the order is live (submitted next, or claimed for release). */
  'hold_booked',
  /** An amend landed on the engine. */
  'amend_landed',
  /** A command's outcome is unknown, or the engine lost the order: frozen until reconciled, hold kept. */
  'recovery_needed',
  /** The house book does not hold what the row names. */
  'hold_mismatch',
  'fill',
  'cancel',
  'expire',
  'reject',
  /** Any close, when the row's fills already cover its quantity: it is recorded as filled. */
  'close_fully_filled',
  /** A booked `hold_unknown` hold that may not go to the engine: released and rejected. */
  'booked_hold_refused',
  /** A `hold_unknown` row whose hold is absent past the in-flight bound. */
  'hold_absent_past_bound',
] as const;

export type SpotOrderEvent = (typeof SPOT_ORDER_EVENTS)[number];

/** The closes `finalize` is asked for, by the status each names. */
export const CLOSE_EVENT = {
  filled: 'fill',
  cancelled: 'cancel',
  expired: 'expire',
  rejected: 'reject',
} as const satisfies Partial<Record<OrderStatus, SpotOrderEvent>>;

/** A missing event means the event does not move a row in that status. */
const DECIDE = {
  pending: {
    hold_reply_lost: 'hold_unknown',
    hold_booked: 'open',
    recovery_needed: 'recovery_required',
    hold_mismatch: 'recovery_required',
    fill: 'filled',
    cancel: 'cancelled',
    expire: 'expired',
    reject: 'rejected',
    close_fully_filled: 'filled',
  },
  open: {
    amend_landed: 'open',
    recovery_needed: 'recovery_required',
    fill: 'filled',
    cancel: 'cancelled',
    expire: 'expired',
    reject: 'rejected',
    close_fully_filled: 'filled',
  },
  filled: {},
  cancelled: {},
  rejected: {},
  expired: {},
  recovery_required: {
    amend_landed: 'open',
    recovery_needed: 'recovery_required',
    fill: 'filled',
    cancel: 'cancelled',
    expire: 'expired',
    reject: 'rejected',
    close_fully_filled: 'filled',
  },
  hold_unknown: {
    hold_booked: 'open',
    hold_mismatch: 'recovery_required',
    close_fully_filled: 'filled',
    booked_hold_refused: 'rejected',
    hold_absent_past_bound: 'cancelled',
  },
} as const satisfies Record<OrderStatus, Partial<Record<SpotOrderEvent, OrderStatus>>>;

/** The status a row in `status` moves to on `event`, or `null` when the event does not move it. */
export function decideSpotOrder(status: OrderStatus, event: SpotOrderEvent): OrderStatus | null {
  const row: Partial<Record<SpotOrderEvent, OrderStatus>> = DECIDE[status];
  return row[event] ?? null;
}

/**
 * The one status a guarded write moves rows to: every status in `from` (the SQL's `WHERE status` set) must accept
 * `event`, and all to the same status. Anything else is a programming error, thrown before the write runs.
 */
export function spotOrderMove(event: SpotOrderEvent, from: readonly [OrderStatus, ...OrderStatus[]]): OrderStatus {
  const targets = new Set(from.map((status) => decideSpotOrder(status, event)));
  const [to] = targets;
  if (targets.size !== 1 || to === null || to === undefined) {
    throw new Error(`spot order: ${event} does not move every one of ${from.join(', ')} to one status`);
  }
  return to;
}

/** The status a new row is written with. */
export function startSpotOrder(start: SpotOrderStart): OrderStatus {
  return START[start];
}
