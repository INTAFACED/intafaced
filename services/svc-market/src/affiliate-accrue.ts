import { formatAmount, mulBps, type Amount } from '@intafaced/ledger-client';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

const AFFILIATE_PRODUCER_PATH = '/internal/affiliates/accrue';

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
  return [
    {
      userId: input.vendorUserId,
      feeAmount,
      feeAsset: input.feeAsset,
      feeEventId: `market.purchase:${input.purchaseId}`,
    },
  ];
}

export async function fireAffiliateAccrue(port: AffiliateAccruePort, legs: readonly AffiliateMarketFeeLeg[]): Promise<void> {
  for (const leg of legs) {
    try {
      await port.accrueMarketFee(leg);
    } catch {}
  }
}

const FETCH_MS = 2_000;

export function createAffiliateAccrueClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): AffiliateAccruePort {
  const url = `${baseUrl.replace(/\/$/, '')}${AFFILIATE_PRODUCER_PATH}`;
  const sign = serviceCallSigner({ service: 'svc-market', audience: 'svc-identity', legacySecret: internalSecret, s2s });

  return {
    async accrueMarketFee(leg) {
      const body = JSON.stringify({
        feeEventId: leg.feeEventId,
        userId: leg.userId,
        feeAmount: formatAmount(leg.feeAmount),
        asset: leg.feeAsset,
        sourceModule: 'market',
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
