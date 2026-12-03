import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';

/**
 * A futures close's profit, loss and margin release, named on the ledger's `postRecipe` door (`futuresRealizeProfit`,
 * `futuresRealizeLoss`, `futuresMarginRelease`): the ledger builds the post. The ids are business keys: the close's, the
 * fill's, the tranche's or the ADL pair's root, or the release's sequence.
 */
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

/** `releaseId` is the release's sequence (`2`) or a fill's or settlement's own root (`<root>:release`). */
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

/** The ledger key the door books this call under: what a replay looks up before it posts again. */
export function callKey(call: PostRecipeCall): string {
  return postRecipeRequest(call).request.idempotencyKey;
}
