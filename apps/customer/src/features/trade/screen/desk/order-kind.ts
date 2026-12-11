import type { Order } from '../../trade-api';
import { scaled } from './order-math';
import { orderTag } from './tif';

export function canEdit(order: Order): boolean {
  const tag = orderTag(order);
  return (
    !order.exit &&
    order.linked?.role !== 'entry' &&
    order.type === 'limit' &&
    order.status === 'open' &&
    !order.recoveryRequired &&
    order.price !== null &&
    (tag === null || tag === 'PO')
  );
}

export const exitKindKey = (kind: 'oco' | 'bracket_exit'): 'Order type oco' | 'Order type bracket exit' =>
  kind === 'oco' ? 'Order type oco' : 'Order type bracket exit';

export function canEditStop(order: Order): boolean {
  return (
    !order.exit &&
    (order.type === 'stop_limit' || order.type === 'stop') &&
    order.status === 'open' &&
    !order.recoveryRequired &&
    order.triggered === null &&
    !!order.stopPrice &&
    order.price !== null &&
    scaled(order.filled) === 0n
  );
}
