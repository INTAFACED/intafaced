import { formatAmount, type Amount } from '@intafaced/ledger-client';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { createSignedJsonPoster } from '@intafaced/contracts/service-auth-http';

export type AffiliatePayFeeLeg = {
  readonly userId: string;
  readonly feeAmount: Amount;
  readonly feeAsset: string;
  readonly feeEventId: string;
};

export interface AffiliateAccruePort {
  accruePayFee(leg: AffiliatePayFeeLeg): Promise<void>;
}

export class NoopAffiliateAccrue implements AffiliateAccruePort {
  async accruePayFee(): Promise<void> {}
}

export type AffiliateLegAfterPaySettlementInput = {
  readonly settlementId: string;
  readonly merchantUserId: string;
  readonly feeAmount: Amount;
  readonly feeAsset: string;
};

export function affiliateLegAfterPaySettlement(input: AffiliateLegAfterPaySettlementInput): AffiliatePayFeeLeg[] {
  if (input.feeAmount <= 0n) return [];
  return [
    { userId: input.merchantUserId, feeAmount: input.feeAmount, feeAsset: input.feeAsset, feeEventId: `pay.settle:${input.settlementId}` },
  ];
}

export function createAffiliateAccrueClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): AffiliateAccruePort {
  const post = createSignedJsonPoster({
    service: 'svc-pay',
    audience: 'svc-identity',
    legacySecret: internalSecret,
    s2s,
    baseUrl,
    path: '/internal/affiliates/accrue',
    allowStatus: [412],
    errorLabel: 'affiliate accrue refused',
  });
  return {
    accruePayFee: (leg) =>
      post({
        feeEventId: leg.feeEventId,
        userId: leg.userId,
        feeAmount: formatAmount(leg.feeAmount),
        asset: leg.feeAsset,
        sourceModule: 'pay',
      }),
  };
}
