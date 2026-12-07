import { held, useResource } from '../shared/resource';
import { useApi } from '../features/session/session';
import { type Payment } from '../features/pay/schemas';

/**
 * The Payments group of the header search (J-home-ia-02 #7). In Business mode a merchant payment id typed or pasted in
 * full is looked up with svc-pay's `payment.get`, which answers only for the signed-in owner's own merchants. Nothing
 * else is searched: a partial id, a Personal profile or a signed-out visit never calls the service.
 */
const PAYMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PaymentState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; payment: Payment }
  /** None of this person's merchants has a payment with that id (svc-pay answers another owner's payment the same way). */
  | { status: 'none' }
  | { status: 'failed' };

export const paymentId = (query: string): string | null => {
  const q = query.trim();
  return PAYMENT_ID.test(q) ? q.toLowerCase() : null;
};

/** Where a payment's record opens in the merchant portal. */
export const paymentHref = (id: string) => `/pay/payments/${encodeURIComponent(id)}`;

/**
 * The lookup for the search box. `scope` names the profile in view: a new profile asks again. An answer is kept with the
 * id and profile it answers, so until the next answer arrives an older one reads as loading, never as this id's payment.
 */
export function usePaymentSearch(query: string, scope: string | null): PaymentState {
  const api = useApi();
  const id = scope ? paymentId(query) : null;
  const key = id ? `${scope}:${id}` : null;
  const { resource } = useResource<PaymentState>(
    (signal) =>
      id
        ? import('./search-payment-find')
            .then(({ findPayment }) => findPayment(api, id, signal))
            .then((state) => ({ ok: true as const, data: state }))
        : held<PaymentState>(),
    key ? `search-payment:${key}` : 'search-payment:idle',
  );
  if (!key) return { status: 'idle' };
  if (resource.status === 'loading') return { status: 'loading' };
  return resource.status === 'ready' ? resource.data : { status: 'failed' };
}
