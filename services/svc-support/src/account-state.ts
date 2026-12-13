import type { AccountState, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { accountStateSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { IdentityGroundingUnwiredError, identitySecretSet } from './identity-grounding-honesty.js';

export interface AccountStateSource {
  stateOf(userId: string): Promise<AccountState | null>;
}

export class DarkAccountState implements AccountStateSource {
  async stateOf(): Promise<AccountState | null> {
    return null;
  }
}

export function createAccountStateClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): AccountStateSource {
  if (!identitySecretSet(internalSecret)) {
    return {
      async stateOf(): Promise<AccountState | null> {
        throw new IdentityGroundingUnwiredError();
      },
    };
  }

  const url = baseUrl.replace(/\/$/, '');
  const sign = serviceCallSigner({ service: 'svc-support', audience: 'svc-identity', legacySecret: internalSecret, s2s });

  return {
    async stateOf(userId: string): Promise<AccountState | null> {
      let response: Response;
      try {
        const target = `${url}/internal/account/${encodeURIComponent(userId)}`;
        response = await fetch(target, {
          method: 'GET',
          headers: {
            'content-type': 'application/json',
            ...sign('', { method: 'GET', url: new URL(target), contentType: 'application/json' }),
          },
        });
      } catch {
        return null;
      }

      if (!response.ok) return null;

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return null;
      }

      const parsed = accountStateSchema.safeParse(body);
      if (!parsed.success) return null;
      if (parsed.data.userId !== userId) return null;
      return parsed.data;
    },
  };
}
