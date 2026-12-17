import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { createSignedJsonPoster } from '@intafaced/contracts/service-auth-http';
import type { AffiliateP2pFeeLeg } from './affiliate-accrue.js';

export interface AffiliatePayoutPort {
  payoutP2pFee(feeEventId: string): Promise<void>;
}

export class NoopAffiliatePayout implements AffiliatePayoutPort {
  async payoutP2pFee(): Promise<void> {}
}

export async function fireAffiliatePayout(port: AffiliatePayoutPort, legs: readonly AffiliateP2pFeeLeg[]): Promise<void> {
  for (const leg of legs) {
    try {
      await port.payoutP2pFee(leg.feeEventId);
    } catch {}
  }
}

export function createAffiliatePayoutClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): AffiliatePayoutPort {
  const post = createSignedJsonPoster({
    service: 'svc-p2p',
    audience: 'svc-identity',
    legacySecret: internalSecret,
    s2s,
    baseUrl,
    path: '/internal/affiliates/payout',
    allowStatus: [412],
    errorLabel: 'affiliate payout refused',
  });
  return { payoutP2pFee: (feeEventId) => post({ feeEventId }) };
}
