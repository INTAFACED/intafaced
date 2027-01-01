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
