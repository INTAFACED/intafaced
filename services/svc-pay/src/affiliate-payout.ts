import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { createSignedJsonPoster } from '@intafaced/contracts/service-auth-http';
import type { AffiliatePayFeeLeg } from './affiliate-accrue.js';

export interface AffiliatePayoutPort {
  payoutPayFee(feeEventId: string): Promise<void>;
}

export class NoopAffiliatePayout implements AffiliatePayoutPort {
  async payoutPayFee(): Promise<void> {}
}

export async function fireAffiliatePayout(port: AffiliatePayoutPort, legs: readonly AffiliatePayFeeLeg[]): Promise<void> {
  for (const leg of legs) {
    try {
      await port.payoutPayFee(leg.feeEventId);
    } catch {}
  }
}

export function createAffiliatePayoutClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): AffiliatePayoutPort {
  const post = createSignedJsonPoster({
    service: 'svc-pay',
    audience: 'svc-identity',
    legacySecret: internalSecret,
    s2s,
    baseUrl,
    path: '/internal/affiliates/payout',
    allowStatus: [412],
    errorLabel: 'affiliate payout refused',
  });
  return { payoutPayFee: (feeEventId) => post({ feeEventId }) };
}
