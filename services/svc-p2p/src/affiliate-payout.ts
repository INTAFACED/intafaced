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
