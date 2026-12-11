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

export function isOrderStatus(status: string): status is OrderStatus {
  return Object.hasOwn(ORDER_FINAL, status);
}

const SPOT_ORDER_STARTS = ['live', 'paper', 'house_maker'] as const;
export type SpotOrderStart = (typeof SPOT_ORDER_STARTS)[number];

const START = {
  live: 'pending',
  paper: 'open',
  house_maker: 'open',
} as const satisfies Record<SpotOrderStart, OrderStatus>;

const SPOT_ORDER_EVENTS = [
  'hold_reply_lost',
  'hold_booked',
  'amend_landed',
  'recovery_needed',
  'hold_mismatch',
  'fill',
  'cancel',
  'expire',
  'reject',
  'close_fully_filled',
  'booked_hold_refused',
  'hold_absent_past_bound',
] as const;

export type SpotOrderEvent = (typeof SPOT_ORDER_EVENTS)[number];

export const CLOSE_EVENT = {
  filled: 'fill',
  cancelled: 'cancel',
  expired: 'expire',
  rejected: 'reject',
} as const satisfies Partial<Record<OrderStatus, SpotOrderEvent>>;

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

export function decideSpotOrder(status: OrderStatus, event: SpotOrderEvent): OrderStatus | null {
  const row: Partial<Record<SpotOrderEvent, OrderStatus>> = DECIDE[status];
  return row[event] ?? null;
}

export function spotOrderMove(event: SpotOrderEvent, from: readonly [OrderStatus, ...OrderStatus[]]): OrderStatus {
  const targets = new Set(from.map((status) => decideSpotOrder(status, event)));
  const [to] = targets;
  if (targets.size !== 1 || to === null || to === undefined) {
    throw new Error(`spot order: ${event} does not move every one of ${from.join(', ')} to one status`);
  }
  return to;
}

export function startSpotOrder(start: SpotOrderStart): OrderStatus {
  return START[start];
}
