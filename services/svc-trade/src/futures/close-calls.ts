import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';

export function futuresProfitCall(input: {
  profitId: string;
  positionId: string;
  userId: string;
  assetId: string;
  amount: Amount;
}): PostRecipeCall {
  return {
    recipe: 'futuresRealizeProfit',
    input: {
      profitId: input.profitId,
      positionId: input.positionId,
      userId: input.userId,
      assetId: input.assetId,
      amount: formatAmount(input.amount),
    },
  };
}

export function futuresLossCall(input: {
  lossId: string;
  positionId: string;
  userId: string;
  assetId: string;
  fromMargin: Amount;
  fromInsurance: Amount;
}): PostRecipeCall {
  return {
    recipe: 'futuresRealizeLoss',
    input: {
      lossId: input.lossId,
      positionId: input.positionId,
      userId: input.userId,
      assetId: input.assetId,
      fromMargin: formatAmount(input.fromMargin),
      fromInsurance: formatAmount(input.fromInsurance),
    },
  };
}

export function futuresReleaseCall(input: {
  releaseId: string | number;
  positionId: string;
  userId: string;
  assetId: string;
  amount: Amount;
  fee?: Amount;
}): PostRecipeCall {
  return {
    recipe: 'futuresMarginRelease',
    input: {
      releaseId: String(input.releaseId),
      positionId: input.positionId,
      userId: input.userId,
      assetId: input.assetId,
      amount: formatAmount(input.amount),
      ...(input.fee !== undefined && input.fee > 0n ? { fee: formatAmount(input.fee) } : {}),
    },
  };
}

export function callKey(call: PostRecipeCall): string {
  return postRecipeRequest(call).request.idempotencyKey;
}
