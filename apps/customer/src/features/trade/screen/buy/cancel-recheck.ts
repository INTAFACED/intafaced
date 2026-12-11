import type { TradeApi } from './deps';
import { clearPending, type Pending } from './write-lock';

export type CancelRecheck =
  | { kind: 'done'; status: string }
  /** The order is known and still open: the note is cleared; the customer may cancel again on purpose. */
  | { kind: 'open' }
  | { kind: 'checking' }
  | { kind: 'unknown' };

export async function recheckCancel(api: Pick<TradeApi, 'order'>, userId: string | null, pending: Pending): Promise<CancelRecheck> {
  if (pending.kind !== 'cancel' || !pending.orderId) return { kind: 'unknown' };
  try {
    const result = await api.order({ id: pending.orderId, symbol: pending.symbol });
    if (!result.ok) return { kind: 'unknown' };
    if (result.data.recoveryRequired) return { kind: 'checking' };
    if (userId) clearPending(userId, pending.id);
    return result.data.status === 'open' ? { kind: 'open' } : { kind: 'done', status: result.data.status };
  } catch {
    return { kind: 'unknown' };
  }
}
