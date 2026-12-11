import { serviceCallSigner, type ServiceCallSignerOptions } from './service-auth-http.js';
import {
  BANK_INTERNAL_WITHDRAWAL_PROCEDURE,
  bankInternalWithdrawalInputSchema,
  bankInternalWithdrawalSchema,
  type BankInternalWithdrawalPort,
  type BankInternalWithdrawalResult,
} from './bank-internal-withdrawal.js';

const UNKNOWN: BankInternalWithdrawalResult = { state: 'unknown', code: 'bank.internal_withdrawal_unknown' };

export function createBankInternalWithdrawalClient(options: {
  bankUrl?: string;
  secret?: string;
  s2s?: ServiceCallSignerOptions['s2s'];
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): BankInternalWithdrawalPort {
  let endpoint: string | null = null;
  try {
    const url = new URL(options.bankUrl ?? '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    endpoint = `${url.href.replace(/\/$/, '')}/trpc/${BANK_INTERNAL_WITHDRAWAL_PROCEDURE}`;
  } catch {
  }
  return {
    async settle(raw) {
      const parsed = bankInternalWithdrawalInputSchema.parse(raw);
      if (endpoint === null || !options.secret || options.secret.length < 32) return UNKNOWN;
      const body = JSON.stringify(parsed);
      const sign = serviceCallSigner({ service: 'svc-pay', audience: 'svc-bank', legacySecret: options.secret, s2s: options.s2s });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 20_000);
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
        if (!response.ok) return UNKNOWN;
        const envelope: unknown = await response.json();
        if (!envelope || typeof envelope !== 'object' || !('result' in envelope)) return UNKNOWN;
        const answer = bankInternalWithdrawalSchema.safeParse((envelope as { result?: { data?: unknown } }).result?.data);
        return answer.success ? answer.data : UNKNOWN;
      } catch {
        return UNKNOWN;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
