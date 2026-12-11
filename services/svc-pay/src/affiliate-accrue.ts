import { formatAmount, type Amount } from '@intafaced/ledger-client';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

const AFFILIATE_PRODUCER_PATH = '/internal/affiliates/accrue';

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
    {
      userId: input.merchantUserId,
      feeAmount: input.feeAmount,
      feeAsset: input.feeAsset,
      feeEventId: `pay.settle:${input.settlementId}`,
    },
  ];
}

const FETCH_MS = 2_000;

export function createAffiliateAccrueClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): AffiliateAccruePort {
  const url = `${baseUrl.replace(/\/$/, '')}${AFFILIATE_PRODUCER_PATH}`;
  const sign = serviceCallSigner({ service: 'svc-pay', audience: 'svc-identity', legacySecret: internalSecret, s2s });

  return {
    async accruePayFee(leg) {
      const body = JSON.stringify({
        feeEventId: leg.feeEventId,
        userId: leg.userId,
        feeAmount: formatAmount(leg.feeAmount),
        asset: leg.feeAsset,
        sourceModule: 'pay',
      });
      const headers = {
        'content-type': 'application/json',
        ...sign(body, { method: 'POST', url: new URL(url), contentType: 'application/json' }),
      };
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(FETCH_MS),
      });
      if (response.ok) return;
      if (response.status === 412) return;
      throw new Error(`affiliate accrue refused (${response.status})`);
    },
  };
}
