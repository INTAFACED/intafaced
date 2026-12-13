import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { createSignedJsonPoster } from '@intafaced/contracts/service-auth-http';
import type { AffiliateMarketFeeLeg } from './affiliate-accrue.js';

export interface AffiliatePayoutPort {
  payoutMarketFee(feeEventId: string): Promise<void>;
}

export class NoopAffiliatePayout implements AffiliatePayoutPort {
  async payoutMarketFee(): Promise<void> {}
}

export async function fireAffiliatePayout(port: AffiliatePayoutPort, legs: readonly AffiliateMarketFeeLeg[]): Promise<void> {
  for (const leg of legs) {
    try {
      await port.payoutMarketFee(leg.feeEventId);
    } catch {}
  }
}

export function createAffiliatePayoutClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): AffiliatePayoutPort {
  const post = createSignedJsonPoster({
    service: 'svc-market',
    audience: 'svc-identity',
    legacySecret: internalSecret,
    s2s,
    baseUrl,
    path: '/internal/affiliates/payout',
    allowStatus: [412],
    errorLabel: 'affiliate payout refused',
  });
  return { payoutMarketFee: (feeEventId) => post({ feeEventId }) };
}
