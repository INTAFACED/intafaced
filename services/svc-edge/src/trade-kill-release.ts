import type { KillSwitchState } from './kill-switch.js';

export interface OpenOrderHold {
  readonly id: string;
  readonly userId: string;
  readonly originalHold: string;
  readonly remainingHold: string;
}

export class CallerOpenOrders {
  private readonly rows = new Map<string, OpenOrderHold & { status: 'open' | 'cancelled' }>();

  open(order: OpenOrderHold): void {
    this.rows.set(order.id, { ...order, status: 'open' });
  }

  status(id: string): 'open' | 'cancelled' | null {
    return this.rows.get(id)?.status ?? null;
  }

  releaseRemaining(userId: string): { id: string; amount: string }[] {
    const released: { id: string; amount: string }[] = [];
    for (const row of this.rows.values()) {
      if (row.userId !== userId || row.status !== 'open') continue;
      released.push({ id: row.id, amount: row.remainingHold });
      this.rows.set(row.id, { ...row, status: 'cancelled' });
    }
    return released;
  }
}

export function placeWhileTradeMayBeKilled(
  state: KillSwitchState,
  book: CallerOpenOrders,
  order: OpenOrderHold,
): { refused: true } | { refused: false } {
  if (state.decide('/api/trade/trpc/orders.create', 'POST').refused) return { refused: true };
  book.open(order);
  return { refused: false };
}

export function cancelAllWhileTradeMayBeKilled(
  state: KillSwitchState,
  book: CallerOpenOrders,
  userId: string,
): { refused: true; released: [] } | { refused: false; released: { id: string; amount: string }[] } {
  if (state.decide('/api/trade/trpc/orders.cancelAll', 'POST').refused) return { refused: true, released: [] };
  return { refused: false, released: book.releaseRemaining(userId) };
}
