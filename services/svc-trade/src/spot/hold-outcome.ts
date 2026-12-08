/**
 * Idempotency key `recipes.orderHold` posts.
 * Read this key back after an unknown post. Do not invent a second key.
 */
export function orderHoldIdempotencyKey(orderId: string): string {
  return `order.hold:${orderId}`;
}

export type HoldRead =
  { readonly status: 'present' } | { readonly status: 'unknown' } | { readonly status: 'absent'; readonly readStartedAt: string };

export interface HoldUnknownAlert {
  readonly orderId: string;
  readonly resolution: 'still_unknown' | 'booked' | 'absent';
  readonly detail: string;
}

export interface HoldUnknownSweepResult {
  readonly examined: number;
  readonly booked: readonly string[];
  readonly absent: readonly string[];
  readonly stillUnknown: readonly string[];
  readonly alerts: readonly HoldUnknownAlert[];
}
