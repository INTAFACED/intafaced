import type { ApiResult } from '../../../shared/api';
import type { StatusFeed } from '../../../shared/notify-reads';
import { isTerminalOrder, type Order } from '../trade-api';
import type { VenueOrder, VenuePosition } from '../venue-api';
import type { ActionResult } from '../venue/VenueKit';

export const OPEN_ORDERS_LIMIT = 200;

export type OpenOrders = {
  readonly total: number;
  readonly capped: boolean;
  readonly markets: ReadonlyArray<{ readonly symbol: string; readonly count: number }>;
};

export function summariseOpenOrders(orders: readonly Order[], limit: number = OPEN_ORDERS_LIMIT): OpenOrders {
  const open = orders.filter((order) => !isTerminalOrder(order));
  const counts = new Map<string, number>();
  for (const order of open) counts.set(order.symbol, (counts.get(order.symbol) ?? 0) + 1);
  return {
    total: open.length,
    capped: orders.length >= limit,
    markets: [...counts].map(([symbol, count]) => ({ symbol, count })),
  };
}

export type CancelEverythingVerdict =
  | { readonly kind: 'done'; readonly cancelled: number }
  | { readonly kind: 'partial'; readonly cancelled: number; readonly left: number }
  | { readonly kind: 'uncertain' }
  | {
      readonly kind: 'refused';
      readonly reason: 'wallet_rejected' | 'wallet_failed' | 'waiting' | 'no_batch' | 'venue';
      readonly detail: string;
    };

export function judgeCancelEverything(expected: number, reply: ApiResult<Order[]>): CancelEverythingVerdict {
  if (!reply.ok) return { kind: 'uncertain' };
  const cancelled = reply.data.filter(isTerminalOrder).length;
  return cancelled >= expected ? { kind: 'done', cancelled } : { kind: 'partial', cancelled, left: expected - cancelled };
}

export function isLiveVenueOrder(order: VenueOrder): boolean {
  return (order.status === 'open' || order.status === 'partially_filled') && Boolean(order.venueClientOrderId);
}

export function summariseVenueOrders(orders: readonly VenueOrder[]): OpenOrders {
  const counts = new Map<string, number>();
  const open = orders.filter(isLiveVenueOrder);
  for (const order of open) counts.set(order.symbol, (counts.get(order.symbol) ?? 0) + 1);
  return { total: open.length, capped: false, markets: [...counts].map(([symbol, count]) => ({ symbol, count })) };
}

export function openVenuePositions(positions: readonly VenuePosition[]): VenuePosition[] {
  return positions.filter((position) => !/^0(\.0*)?$/.test(position.size));
}

export function cancelBatches<T>(ids: readonly T[], most: number): T[][] {
  if (most < 1) return [];
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += most) out.push(ids.slice(i, i + most));
  return out;
}

export function judgeVenueCancel(expected: number, answers: readonly ActionResult[]): CancelEverythingVerdict {
  let cancelled = 0;
  for (const [i, answer] of answers.entries()) {
    if (answer.kind === 'unknown') return { kind: 'uncertain' };
    if (answer.kind === 'outcome' && answer.outcome.accepted) {
      cancelled += (answer.outcome.legs ?? []).filter((leg) => leg.accepted).length;
      continue;
    }
    if (i > 0 || cancelled > 0) break;
    if (answer.kind === 'rejected') return { kind: 'refused', reason: 'wallet_rejected', detail: '' };
    if (answer.kind === 'waiting') return { kind: 'refused', reason: 'waiting', detail: '' };
    if (answer.kind === 'wallet_failed') return { kind: 'refused', reason: 'wallet_failed', detail: answer.message };
    if (answer.kind === 'refused') return { kind: 'refused', reason: 'venue', detail: answer.message };
    if (answer.kind === 'outcome' && !answer.outcome.accepted)
      return { kind: 'refused', reason: 'venue', detail: answer.outcome.refusal.detail };
  }
  return cancelled >= expected ? { kind: 'done', cancelled } : { kind: 'partial', cancelled, left: expected - cancelled };
}

export function openIncidents(feed: StatusFeed): StatusFeed['incidents'] {
  return feed.incidents.filter((incident) => incident.resolvedAt === null);
}
