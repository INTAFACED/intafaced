import { formatAmount, type Amount } from '@intafaced/ledger-client';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

const AFFILIATE_PRODUCER_PATH = '/internal/affiliates/accrue';

export type AffiliateFeeLeg = {
  readonly userId: string;
  readonly feeAmount: Amount;
  readonly feeAsset: string;
  readonly feeEventId: string;
};

export interface AffiliateAccruePort {
  accrueTradeFee(leg: AffiliateFeeLeg): Promise<void>;
}

export class NoopAffiliateAccrue implements AffiliateAccruePort {
  async accrueTradeFee(): Promise<void> {}
}

export type AffiliateLegsAfterFillInput = {
  readonly fillId: string;
  readonly makerUserId: string;
  readonly takerUserId: string;
  readonly makerFee: Amount;
  readonly takerFee: Amount;
  readonly makerFeeAsset: string;
  readonly takerFeeAsset: string;
  readonly houseMmUserId: string;
};

export function affiliateLegsAfterFill(input: AffiliateLegsAfterFillInput): AffiliateFeeLeg[] {
  const legs: AffiliateFeeLeg[] = [];
  if (input.makerFee > 0n && input.makerUserId !== input.houseMmUserId) {
    legs.push({
      userId: input.makerUserId,
      feeAmount: input.makerFee,
      feeAsset: input.makerFeeAsset,
      feeEventId: `${input.fillId}:maker`,
    });
  }
  if (input.takerFee > 0n && input.takerUserId !== input.houseMmUserId) {
    legs.push({
      userId: input.takerUserId,
      feeAmount: input.takerFee,
      feeAsset: input.takerFeeAsset,
      feeEventId: `${input.fillId}:taker`,
    });
  }
  return legs;
}

export async function fireAffiliateAccrue(port: AffiliateAccruePort, legs: readonly AffiliateFeeLeg[]): Promise<void> {
  for (const leg of legs) {
    try {
      await port.accrueTradeFee(leg);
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
  const authHeaders = serviceCallSigner({ service: 'svc-trade', audience: 'svc-identity', legacySecret: internalSecret, s2s });

  return {
    async accrueTradeFee(leg) {
      const body = JSON.stringify({
        feeEventId: leg.feeEventId,
        userId: leg.userId,
        feeAmount: formatAmount(leg.feeAmount),
        asset: leg.feeAsset,
        sourceModule: 'trade',
      });
      const headers = {
        'content-type': 'application/json',
        ...authHeaders(body, { method: 'POST', url: new URL(url), contentType: 'application/json' }),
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
