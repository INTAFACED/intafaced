import { wentNowhere, type ApiClient } from '../../../../shared/api';
import { isTerminalOrder, orderSchema, placeBody, type Draft, type Order } from '../../trade-api';
import type { ScaleOutcome } from './ticket/scale-flow';

export type ResendResult =
  { ok: true; order: Order } | { ok: false; reason: 'unsure' | 'refused' | 'unauthorized' | 'forbidden'; code?: string };

export function resendOutcome(result: ResendResult): ScaleOutcome {
  if (result.ok) return 'accounted';
  if (result.reason === 'unsure') return 'lost';
  if (result.reason === 'unauthorized') return 'unauthorized';
  if (result.reason === 'forbidden') return 'forbidden';
  return 'refused';
}

export const CONFLICT_CODE = 'trade.client_order_id_conflict';

export async function resendOrder(client: ApiClient, draft: Draft): Promise<ResendResult> {
  const result = await client.rest('/orders', orderSchema, { method: 'POST', body: placeBody(draft) });
  if (!result.ok) {
    if (result.reason === 'uncertain' || wentNowhere(result)) return { ok: false, reason: 'unsure' };
    if (result.reason === 'unauthorized') return { ok: false, reason: 'unauthorized' };
    if (result.reason === 'forbidden') return { ok: false, reason: 'forbidden' };
    return { ok: false, reason: 'refused', ...(result.code ? { code: result.code } : {}) };
  }
  const order = result.data;
  if (order.symbol !== draft.symbol || order.clientOrderId !== draft.clientOrderId) return { ok: false, reason: 'unsure' };
  if (order.recoveryRequired && !isTerminalOrder(order)) return { ok: false, reason: 'unsure' };
  return { ok: true, order };
}
