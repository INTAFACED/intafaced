import { serviceCallSigner, type ServiceAuthMode } from './service-auth-http.js';
import type { ServiceSigner } from './service-keys.js';
import {
  bankApproverEligibilityInputSchema,
  bankApproverEligibilitySchema,
  type BankApproverEligibilityPort,
  type BankApproverEligibilityResult,
} from './bank-approver-eligibility.js';

const UNAVAILABLE: BankApproverEligibilityResult = { state: 'unavailable', code: 'bank.approver_eligibility_unavailable' };

export function createBankApproverEligibilityClient(options: {
  bankUrl?: string;
  secret?: string;
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): BankApproverEligibilityPort {
  let endpoint: string | null = null;
  try {
    const url = new URL(options.bankUrl ?? '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    endpoint = `${url.href.replace(/\/$/, '')}/trpc/business.approverEligibility`;
  } catch {}
  const secret = options.secret ?? '';
  const keyed = options.s2s?.mode === 'keypair';
  const sign = serviceCallSigner({ service: 'svc-pay', audience: 'svc-bank', legacySecret: secret, s2s: options.s2s });
  return {
    async check(raw) {
      if (endpoint === null || (!keyed && secret.length < 32)) return UNAVAILABLE;
      const parsed = bankApproverEligibilityInputSchema.safeParse(raw);
      if (!parsed.success) return UNAVAILABLE;
      const body = JSON.stringify(parsed.data);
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
        const answer = bankApproverEligibilitySchema.safeParse((envelope as { result?: { data?: unknown } }).result?.data);
        return answer.success ? answer.data : UNAVAILABLE;
      } catch {
        return UNAVAILABLE;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
