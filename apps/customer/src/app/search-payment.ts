import { held, useResource } from '../shared/resource';
import type { ApiClient } from '../shared/api';
import { useApi } from '../features/session/session';
import type { Payment } from '../features/pay/schemas';

const PAYMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PaymentState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; payment: Payment }
  | { status: 'none' }
  | { status: 'failed' };

export const paymentId = (query: string): string | null => {
  const q = query.trim();
  return PAYMENT_ID.test(q) ? q.toLowerCase() : null;
};

export const paymentHref = (id: string) => `/pay/payments/${encodeURIComponent(id)}`;

export async function findPayment(api: Pick<ApiClient, 'call'>, id: string, signal: AbortSignal): Promise<PaymentState> {
  const { PAY_PAYMENT_GET } = await import('@intafaced/contracts/pay-payment-procedures');
  const answer = await api.call(PAY_PAYMENT_GET, { paymentId: id }, { signal });
  if (answer.ok) return answer.data.id.toLowerCase() === id ? { status: 'ready', payment: answer.data } : { status: 'none' };
  return answer.status === 404 && answer.code === 'NOT_FOUND' ? { status: 'none' } : { status: 'failed' };
}

export function usePaymentSearch(query: string, scope: string | null): PaymentState {
  const api = useApi();
  const id = scope ? paymentId(query) : null;
  const key = id ? `${scope}:${id}` : null;
  const { resource } = useResource<PaymentState>(
    (signal) => (id ? findPayment(api, id, signal).then((state) => ({ ok: true as const, data: state })) : held<PaymentState>()),
    key ? `search-payment:${key}` : 'search-payment:idle',
  );
  if (!key) return { status: 'idle' };
  if (resource.status === 'loading') return { status: 'loading' };
  return resource.status === 'ready' ? resource.data : { status: 'failed' };
}
