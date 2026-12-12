import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { IDENTITY_HOLDER_NAME_CHECK_PATH, holderNameCheckSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { InstrumentError } from './instruments.js';

export interface HolderNameRule {
  assertOwnName(userId: string, name: string): Promise<void>;
}

const FETCH_MS = 3_000;

const unverifiable = (why: string) =>
  new InstrumentError(`Your name on this account could not be checked (${why}); nothing was saved`, 'p2p.holder_name_unverifiable');

export function createIdentityHolderNameRule(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): HolderNameRule {
  const url = `${baseUrl.replace(/\/+$/, '')}${IDENTITY_HOLDER_NAME_CHECK_PATH}`;
  const sign = serviceCallSigner({ service: 'svc-p2p', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  return {
    async assertOwnName(userId, name) {
      const body = JSON.stringify({ userId, name });
      let response: Response;
      try {
        response = await fetchFn(url, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'content-type': 'application/json',
            ...sign(body, { method: 'POST', url: new URL(url), contentType: 'application/json' }),
          },
          body,
          signal: AbortSignal.timeout(FETCH_MS),
        });
      } catch {
        throw unverifiable('identity did not answer');
      }
      if (!response.ok) throw unverifiable(`identity refused (${response.status})`);
      const parsed = holderNameCheckSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) throw unverifiable('identity answered out of shape');
      if (parsed.data.userId.toLowerCase() !== userId.toLowerCase()) throw unverifiable('identity answered for another account');
      switch (parsed.data.outcome) {
        case 'match':
          return;
        case 'mismatch':
          throw new InstrumentError(
            'The account holder must be you: the name does not match your verified name, so nothing was saved',
            'p2p.holder_name_mismatch',
          );
        case 'unverified':
          throw new InstrumentError(
            'Your legal name is not verified yet, so an account in your name cannot be checked; nothing was saved',
            'p2p.holder_name_unverified',
          );
        case 'inactive':
          throw unverifiable('this account is not active');
        case 'unconfigured':
          throw unverifiable('verified names cannot be read in this deployment');
      }
    },
  };
}

export function unwiredHolderNameRule(): HolderNameRule {
  return {
    async assertOwnName() {
      throw unverifiable('the identity service is not connected');
    },
  };
}
