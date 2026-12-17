import { formatAmount, type Amount } from '@intafaced/ledger-client';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { createSignedJsonPoster } from '@intafaced/contracts/service-auth-http';

export type AffiliateP2pFeeLeg = {
  readonly userId: string;
  readonly feeAmount: Amount;
  readonly feeAsset: string;
  readonly feeEventId: string;
};

export interface AffiliateAccruePort {
  accrueP2pFee(leg: AffiliateP2pFeeLeg): Promise<void>;
}

export class NoopAffiliateAccrue implements AffiliateAccruePort {
  async accrueP2pFee(): Promise<void> {}
}

export type AffiliateLegAfterP2pReleaseInput = {
  readonly tradeId: string;
  readonly sellerId: string;
  readonly feeAmount: Amount;
  readonly feeAsset: string;
};

export function affiliateLegAfterP2pRelease(input: AffiliateLegAfterP2pReleaseInput): AffiliateP2pFeeLeg[] {
  if (input.feeAmount <= 0n) return [];
  return [{ userId: input.sellerId, feeAmount: input.feeAmount, feeAsset: input.feeAsset, feeEventId: `p2p.release:${input.tradeId}` }];
}

export function createAffiliateAccrueClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): AffiliateAccruePort {
  const post = createSignedJsonPoster({
    service: 'svc-p2p',
    audience: 'svc-identity',
    legacySecret: internalSecret,
    s2s,
    baseUrl,
    path: '/internal/affiliates/accrue',
    allowStatus: [412],
    errorLabel: 'affiliate accrue refused',
  });
  return {
    accrueP2pFee: (leg) =>
      post({
        feeEventId: leg.feeEventId,
        userId: leg.userId,
        feeAmount: formatAmount(leg.feeAmount),
        asset: leg.feeAsset,
        sourceModule: 'p2p',
      }),
  };
}
