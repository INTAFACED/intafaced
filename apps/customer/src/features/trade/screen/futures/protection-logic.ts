import type { Position } from '@intafaced/exchange-contract/schemas';
import { dec, str, sub, times } from '../../../../data/decimal';
import type { ConditionalOrder } from './api';

export type Leg = 'take_profit' | 'stop_loss';

const LIVE = new Set<ConditionalOrder['status']>(['armed', 'triggered']);

export function legsOf(orders: readonly ConditionalOrder[], positionId: string | null): Record<Leg, ConditionalOrder | null> {
  const pick = (leg: Leg) => {
    const mine = orders.filter((o) => o.positionId === positionId && o.attachment === leg);
    const live = mine.filter((o) => LIVE.has(o.status));
    const pool = live.length > 0 ? live : mine;
    return pool.reduce<ConditionalOrder | null>((latest, o) => (latest === null || o.createdAt > latest.createdAt ? o : latest), null);
  };
  return positionId === null ? { take_profit: null, stop_loss: null } : { take_profit: pick('take_profit'), stop_loss: pick('stop_loss') };
}

export function estimatedResult(position: Position, price: string, quantity?: string | null): string | null {
  const at = dec(price);
  const entry = dec(position.entryPrice);
  const size = quantity ? dec(quantity) : dec(position.contracts);
  if (at === null || at <= 0n || entry === null || size === null) return null;
  const move = position.side === 'long' ? sub(at, entry) : sub(entry, at);
  return str(times(move, size));
}

export function sideOfMark(position: Position, leg: Leg): 'above' | 'below' | null {
  if (position.side !== 'long' && position.side !== 'short') return null;
  return legSide(position.side, leg);
}

export function legSide(side: 'long' | 'short', leg: Leg): 'above' | 'below' {
  return (side === 'long') === (leg === 'take_profit') ? 'above' : 'below';
}

export function partProblem(value: string, contracts: string): 'invalid' | 'overPosition' | null {
  if (value.trim() === '') return null;
  const parsed = dec(value.trim());
  if (parsed === null || parsed <= 0n) return 'invalid';
  const held = dec(contracts);
  return held !== null && parsed > held ? 'overPosition' : null;
}

export function coverage(
  order: ConditionalOrder,
  contracts: string,
): { whole: true } | { whole: false; part: string; rest: string } | null {
  if (order.wholePosition !== false) return { whole: true };
  const part = dec(order.quantity);
  const held = dec(contracts);
  if (part === null || held === null) return null;
  return { whole: false, part: order.quantity, rest: str(held > part ? sub(held, part) : 0n) };
}

export function priceProblem(value: string): 'invalid' | null {
  if (value.trim() === '') return null;
  const parsed = dec(value.trim());
  return parsed === null || parsed <= 0n ? 'invalid' : null;
}

export function entryLegProblem(side: 'long' | 'short', leg: Leg, value: string, mark: string | null): 'invalid' | 'wrongSide' | null {
  if (value.trim() === '') return null;
  const price = dec(value.trim());
  if (price === null || price <= 0n) return 'invalid';
  const at = mark === null ? null : dec(mark);
  if (at === null) return null;
  return (legSide(side, leg) === 'above' ? price > at : price < at) ? null : 'wrongSide';
}

export function failedOutcome(
  order: ConditionalOrder,
  positions: readonly Position[] | null,
): {
  closed: string | null;
  closeOrder: string | null;
  position: { state: 'open' | 'closing'; contracts: string; side: Position['side'] } | { state: 'gone' } | 'unknown';
} {
  const closedRaw = order.closedQuantity ?? null;
  const closedAt = closedRaw === null ? null : dec(closedRaw);
  const closed = closedAt !== null && closedAt > 0n ? closedRaw : null;
  const closeOrder = order.closeOrderId ?? null;
  if (positions === null) return { closed, closeOrder, position: 'unknown' };
  const now =
    order.positionId === null
      ? undefined
      : positions.find((p) => p.id === order.positionId && (p.status ?? 'open') !== 'closed' && p.status !== 'liquidated');
  return {
    closed,
    closeOrder,
    position: now ? { state: now.status === 'closing' ? 'closing' : 'open', contracts: now.contracts, side: now.side } : { state: 'gone' },
  };
}
