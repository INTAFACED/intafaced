import { unwrapTrpcData } from './action-approval-client.js';
import { serviceCallSigner, type ServiceAuthMode } from './service-auth-http.js';
import type { ServiceName, ServiceSigner } from './service-keys.js';
import {
  IDENTITY_SAFE_MONEY_PROCEDURE,
  identitySafeMoneyInputSchema,
  identitySafeMoneySchema,
  type IdentitySafeMoneyPort,
  type IdentitySafeMoneyResult,
} from './identity-safe-money.js';

const UNAVAILABLE: IdentitySafeMoneyResult = { state: 'unavailable', code: 'identity.safe_money_unavailable' };

export function createIdentitySafeMoneyClient(options: {
  identityUrl?: string;
  secret?: string;
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  service?: Extract<ServiceName, 'svc-trade' | 'svc-notify'>;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): IdentitySafeMoneyPort {
  let endpoint: string | null = null;
  try {
    const url = new URL(options.identityUrl ?? '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    endpoint = `${url.href.replace(/\/$/, '')}/trpc/${IDENTITY_SAFE_MONEY_PROCEDURE}`;
  } catch {}
  const secret = options.secret ?? '';
  const keyed = options.s2s?.mode === 'keypair';
  const sign = serviceCallSigner({
    service: options.service ?? 'svc-trade',
    audience: 'svc-identity',
    legacySecret: secret,
    s2s: options.s2s,
  });
  return {
    async read(raw) {
      if (endpoint === null || (!keyed && secret.length < 32)) return UNAVAILABLE;
      const parsed = identitySafeMoneyInputSchema.safeParse(raw);
      if (!parsed.success) return UNAVAILABLE;
      const body = JSON.stringify(parsed.data);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 3000);
      try {
        const auth = sign(body, { method: 'POST', url: new URL(endpoint), contentType: 'application/json' });
        const response = await (options.fetcher ?? fetch)(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: controller.signal,
          headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...auth },
          body,
        });
        if (!response.ok) return UNAVAILABLE;
        const answer = identitySafeMoneySchema.safeParse(unwrapTrpcData(await response.json()));
        return answer.success ? { state: 'read', data: answer.data } : UNAVAILABLE;
      } catch {
        return UNAVAILABLE;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
