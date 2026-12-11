import type { Order } from './deps';
import { dec } from './trade-math';

const MAX_ORDER_ROWS = 20;

export type OrderStatusWord = 'open' | 'partly' | 'filled' | 'cancelled' | 'rejected' | 'expired' | 'checking';

export function statusWord(order: Pick<Order, 'status' | 'filled' | 'remaining' | 'recoveryRequired'>): OrderStatusWord | null {
  if (order.recoveryRequired) return 'checking';
  switch (order.status) {
    case 'open': {
      const filled = dec(order.filled);
      const remaining = dec(order.remaining);
      return filled !== null && filled > 0n && remaining !== null && remaining > 0n ? 'partly' : 'open';
    }
    case 'closed':
      return 'filled';
    case 'canceled':
      return 'cancelled';
    case 'rejected':
      return 'rejected';
    case 'expired':
      return 'expired';
    default:
      return null;
  }
}

export function canCancel(order: Pick<Order, 'status' | 'recoveryRequired'>): boolean {
  return order.status === 'open' && !order.recoveryRequired;
}

export function pickRows(open: readonly Order[], closed: readonly Order[], limit = MAX_ORDER_ROWS): Order[] {
  const seen = new Set<string>();
  const unique = (rows: readonly Order[]) =>
    rows.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true))).sort((a, b) => b.timestamp - a.timestamp);
  const working = unique([...open, ...closed.filter((row) => row.recoveryRequired)]);
  const finished = unique(closed);
  return [...working, ...finished].slice(0, limit);
}

export function baseOf(symbol: string): string {
  return symbol.split('/')[0] ?? symbol;
}
