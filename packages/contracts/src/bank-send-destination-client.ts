import { serviceCallSigner, type ServiceCallSignerOptions } from './service-auth-http.js';
import {
  BANK_SEND_DESTINATION_PROCEDURE,
  bankSendDestinationInputSchema,
  bankSendDestinationSchema,
  type BankSendDestinationPort,
  type BankSendDestinationResult,
} from './bank-send-destination.js';

const UNAVAILABLE: BankSendDestinationResult = { state: 'unavailable', code: 'bank.send_destination_unavailable' };

export function createBankSendDestinationClient(options: {
  bankUrl?: string;
  secret?: string;
  s2s?: ServiceCallSignerOptions['s2s'];
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): BankSendDestinationPort {
  let endpoint: string | null = null;
  try {
    const url = new URL(options.bankUrl ?? '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    endpoint = `${url.href.replace(/\/$/, '')}/trpc/${BANK_SEND_DESTINATION_PROCEDURE}`;
  } catch {
  }
  return {
    async check(raw) {
      if (endpoint === null || !options.secret || options.secret.length < 32) return UNAVAILABLE;
      const parsed = bankSendDestinationInputSchema.safeParse(raw);
      if (!parsed.success) return UNAVAILABLE;
      const body = JSON.stringify(parsed.data);
      const sign = serviceCallSigner({ service: 'svc-pay', audience: 'svc-bank', legacySecret: options.secret, s2s: options.s2s });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 3000);
      try {
        const response = await (options.fetcher ?? fetch)(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: controller.signal,
          headers: {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            ...sign(body, { method: 'POST', url: new URL(endpoint), contentType: 'application/json' }),
          },
          body,
        });
        if (!response.ok) return UNAVAILABLE;
        const envelope: unknown = await response.json();
        if (!envelope || typeof envelope !== 'object' || !('result' in envelope)) return UNAVAILABLE;
        const answer = bankSendDestinationSchema.safeParse((envelope as { result?: { data?: unknown } }).result?.data);
        return answer.success ? answer.data : UNAVAILABLE;
      } catch {
        return UNAVAILABLE;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
