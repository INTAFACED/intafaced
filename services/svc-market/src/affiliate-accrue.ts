import { formatAmount, mulBps, type Amount } from '@intafaced/ledger-client';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { createSignedJsonPoster } from '@intafaced/contracts/service-auth-http';

export type AffiliateMarketFeeLeg = {
  readonly userId: string;
  readonly feeAmount: Amount;
  readonly feeAsset: string;
  readonly feeEventId: string;
};

export interface AffiliateAccruePort {
  accrueMarketFee(leg: AffiliateMarketFeeLeg): Promise<void>;
}

export class NoopAffiliateAccrue implements AffiliateAccruePort {
  async accrueMarketFee(): Promise<void> {}
}

export type AffiliateLegAfterMarketPurchaseInput = {
  readonly purchaseId: string;
  readonly vendorUserId: string;
  readonly snapshotPrice: Amount;
  readonly snapshotBps: number;
  readonly feeAsset: string;
};

export function affiliateLegAfterMarketPurchase(input: AffiliateLegAfterMarketPurchaseInput): AffiliateMarketFeeLeg[] {
  const feeAmount = mulBps(input.snapshotPrice, input.snapshotBps, 'floor');
  if (feeAmount <= 0n) return [];
  return [{ userId: input.vendorUserId, feeAmount, feeAsset: input.feeAsset, feeEventId: `market.purchase:${input.purchaseId}` }];
}

export async function fireAffiliateAccrue(port: AffiliateAccruePort, legs: readonly AffiliateMarketFeeLeg[]): Promise<void> {
  for (const leg of legs) {
    try {
      await port.accrueMarketFee(leg);
    } catch {}
  }
}

export function createAffiliateAccrueClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): AffiliateAccruePort {
  const post = createSignedJsonPoster({
    service: 'svc-market',
    audience: 'svc-identity',
    legacySecret: internalSecret,
    s2s,
    baseUrl,
    path: '/internal/affiliates/accrue',
    allowStatus: [412],
    errorLabel: 'affiliate accrue refused',
  });
  return {
    accrueMarketFee: (leg) =>
      post({
        feeEventId: leg.feeEventId,
        userId: leg.userId,
        feeAmount: formatAmount(leg.feeAmount),
        asset: leg.feeAsset,
        sourceModule: 'market',
      }),
  };
}
