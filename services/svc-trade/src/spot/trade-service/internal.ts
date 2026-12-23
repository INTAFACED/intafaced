import type { Amount } from '@intafaced/ledger-client';
const TRADE_PUBLIC_TAPE_LIMIT_UNSET = 'trade.public_tape_limit_unset' as const;

const PUBLIC_TAPE_LIMIT_MAX = 500;

class PublicTapeLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof TRADE_PUBLIC_TAPE_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'PublicTapeLimitUnsetError';
  }
}

export function publishedPublicTapeLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > PUBLIC_TAPE_LIMIT_MAX) {
    throw new PublicTapeLimitUnsetError('public tape limit is unset — refuse to invent 100', TRADE_PUBLIC_TAPE_LIMIT_UNSET);
  }
  return value;
}

export const TRADE_FILLS_MINE_LIMIT_UNSET = 'trade.fills_mine_limit_unset' as const;

const FILLS_MINE_LIMIT_MAX = 500;

export class FillsMineLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof TRADE_FILLS_MINE_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'FillsMineLimitUnsetError';
  }
}

export function publishedFillsMineLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > FILLS_MINE_LIMIT_MAX) {
    throw new FillsMineLimitUnsetError('fills.mine limit is unset — refuse to invent 100', TRADE_FILLS_MINE_LIMIT_UNSET);
  }
  return value;
}

export const TRADE_ORDER_HISTORY_LIMIT_UNSET = 'trade.order_history_limit_unset' as const;

const ORDER_HISTORY_LIMIT_MAX = 500;

export class OrderHistoryLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof TRADE_ORDER_HISTORY_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'OrderHistoryLimitUnsetError';
  }
}

export function publishedOrderHistoryLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > ORDER_HISTORY_LIMIT_MAX) {
    throw new OrderHistoryLimitUnsetError('orders.history limit is unset — refuse to invent 100', TRADE_ORDER_HISTORY_LIMIT_UNSET);
  }
  return value;
}

const TRADE_ADMIN_OPEN_ORDERS_LIMIT_UNSET = 'trade.admin_open_orders_limit_unset' as const;

const ADMIN_OPEN_ORDERS_LIMIT_MAX = 500;

class AdminOpenOrdersLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof TRADE_ADMIN_OPEN_ORDERS_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'AdminOpenOrdersLimitUnsetError';
  }
}

export function publishedAdminOpenOrdersLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > ADMIN_OPEN_ORDERS_LIMIT_MAX) {
    throw new AdminOpenOrdersLimitUnsetError('adminOpenOrders limit is unset — refuse to invent 100', TRADE_ADMIN_OPEN_ORDERS_LIMIT_UNSET);
  }
  return value;
}

export const TRADE_OPEN_ORDERS_LIMIT_UNSET = 'trade.open_orders_limit_unset' as const;

const OPEN_ORDERS_LIMIT_MAX = 500;

export class OpenOrdersLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof TRADE_OPEN_ORDERS_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'OpenOrdersLimitUnsetError';
  }
}

export function publishedOpenOrdersLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > OPEN_ORDERS_LIMIT_MAX) {
    throw new OpenOrdersLimitUnsetError('orders.open limit is unset — refuse to invent 100', TRADE_OPEN_ORDERS_LIMIT_UNSET);
  }
  return value;
}

export function fillsProveNoFill(filledQty: Amount, fills: { count: number; qty: Amount }): boolean {
  return fills.count === 0 && fills.qty === 0n && filledQty === 0n;
}
