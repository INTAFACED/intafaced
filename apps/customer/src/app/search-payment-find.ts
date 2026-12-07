import type { ApiClient } from '../shared/api';
import { PAY_PAYMENT_GET } from '@intafaced/contracts/pay-payment-procedures';
import type { PaymentState } from './search-payment';

/**
 * One lookup, loaded only when a full payment id is typed (./search-payment.ts), so the app's first file does not carry
 * svc-pay's records. Only svc-pay's own not found reads as none (it answers another owner's payment the same way, so the search
 * never says whose an id is). Anything else, a refusal with a named blocker, a route the gateway has not wired or a
 * lost answer, is a failure the panel names, never "no results".
 */
export async function findPayment(api: Pick<ApiClient, 'call'>, id: string, signal: AbortSignal): Promise<PaymentState> {
  const answer = await api.call(PAY_PAYMENT_GET, { paymentId: id }, { signal });
  if (answer.ok) return answer.data.id.toLowerCase() === id ? { status: 'ready', payment: answer.data } : { status: 'none' };
  return answer.status === 404 && answer.code === 'NOT_FOUND' ? { status: 'none' } : { status: 'failed' };
}
