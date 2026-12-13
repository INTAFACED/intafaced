import { unwrapTrpcData } from './action-approval-client.js';
import { serviceCallSigner, type ServiceAuthMode } from './service-auth-http.js';
import type { ServiceSigner } from './service-keys.js';
import {
  IDENTITY_WATCHLISTS_PROCEDURE,
  identityWatchlistsInputSchema,
  identityWatchlistsSchema,
  type IdentityWatchlistsPort,
  type IdentityWatchlistsResult,
} from './identity-watchlists.js';

const UNAVAILABLE: IdentityWatchlistsResult = { state: 'unavailable', code: 'identity.watchlists_unavailable' };

export function createIdentityWatchlistsClient(options: {
  identityUrl?: string;
  secret?: string;
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): IdentityWatchlistsPort {
  let endpoint: string | null = null;
  try {
    const url = new URL(options.identityUrl ?? '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    endpoint = `${url.href.replace(/\/$/, '')}/trpc/${IDENTITY_WATCHLISTS_PROCEDURE}`;
  } catch {}
  const secret = options.secret ?? '';
  const keyed = options.s2s?.mode === 'keypair';
  const sign = serviceCallSigner({ service: 'svc-notify', audience: 'svc-identity', legacySecret: secret, s2s: options.s2s });
  return {
    async read(raw) {
      if (endpoint === null || (!keyed && secret.length < 32)) return UNAVAILABLE;
      const parsed = identityWatchlistsInputSchema.safeParse(raw);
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
        const answer = identityWatchlistsSchema.safeParse(unwrapTrpcData(await response.json()));
        return answer.success ? { state: 'read', lists: answer.data.lists } : UNAVAILABLE;
      } catch {
        return UNAVAILABLE;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
