import type { Amount } from '@intafaced/ledger-client';

export type AffiliateP2pFeeLeg = {
  readonly userId: string;
  readonly feeAmount: Amount;
  readonly feeAsset: string;
  readonly feeEventId: string;
};

export interface AffiliateAccruePort {
  accrueP2pFee(leg: AffiliateP2pFeeLeg): Promise<void>;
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
