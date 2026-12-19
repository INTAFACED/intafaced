import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

export interface MerchantEmailInviteClaim {
  readonly userId: string;
  readonly email: string;
}

export interface MerchantEmailInviteClaimer {
  claim(input: MerchantEmailInviteClaim): Promise<void>;
}

const CLAIM_TRANSPORT_MS = 5_000;
const CLAIM_PATH = '/internal/merchant-team/claim-email-invites';

export function createPayMerchantEmailInviteClaimer(
  payUrl: string,
  internalSecret: string,
  fetchImpl: typeof fetch = fetch,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): MerchantEmailInviteClaimer {
  const sign = serviceCallSigner({ service: 'svc-identity', audience: 'svc-pay', legacySecret: internalSecret, s2s });
  return {
    async claim(input) {
      const body = JSON.stringify({ userId: input.userId, email: input.email });
      const target = new URL(CLAIM_PATH, payUrl);
      const response = await fetchImpl(target, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...sign(body, { method: 'POST', url: target, contentType: 'application/json' }),
        },
        body,
        signal: AbortSignal.timeout(CLAIM_TRANSPORT_MS),
      });
      if (!response.ok) {
        throw new Error('merchant email invite claim refused');
      }
    },
  };
}
