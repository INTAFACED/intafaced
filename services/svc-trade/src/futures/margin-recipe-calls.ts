import { formatAmount, type Amount } from '@intafaced/ledger-client';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';

/**
 * A futures position's margin and a futures order's hold, named on the ledger's `postRecipe` door (`futuresMarginLock`,
 * `futuresMarginAdd`, `futuresOrderMarginHold`, `futuresOrderMarginApply`, `futuresOrderMarginRelease`): the ledger builds
 * the post. The ids are business keys: the position's, the order's, the top-up's sequence or the fill's key.
 */
export function futuresLockCall(input: { positionId: string; userId: string; assetId: string; amount: Amount }): PostRecipeCall {
  return { recipe: 'futuresMarginLock', input: { ...input, amount: formatAmount(input.amount) } };
}

/** `sequence` is the top-up's, at least 1: the same sequence is the same top-up, and books once. */
export function futuresAddCall(input: {
  positionId: string;
  userId: string;
  assetId: string;
  amount: Amount;
  sequence: number;
}): PostRecipeCall {
  return { recipe: 'futuresMarginAdd', input: { ...input, amount: formatAmount(input.amount) } };
}

export function futuresOrderHoldCall(input: { orderId: string; userId: string; assetId: string; amount: Amount }): PostRecipeCall {
  return { recipe: 'futuresOrderMarginHold', input: { ...input, amount: formatAmount(input.amount) } };
}

/** `sequence` names which release of the order it is: the same sequence is the same release, and books once. */
export function futuresOrderReleaseCall(input: {
  orderId: string;
  userId: string;
  assetId: string;
  amount: Amount;
  sequence: number;
}): PostRecipeCall {
  return { recipe: 'futuresOrderMarginRelease', input: { ...input, amount: formatAmount(input.amount) } };
}

/** One fill's margin into the position's pot and its fee, if any, to `trade`'s fee pot; `fillId` is the fill's key. */
export function futuresOrderApplyCall(input: {
  orderId: string;
  userId: string;
  assetId: string;
  positionId: string;
  fillId: string;
  amount: Amount;
  fee?: Amount;
}): PostRecipeCall {
  const { fee, ...rest } = input;
  return {
    recipe: 'futuresOrderMarginApply',
    input: { ...rest, amount: formatAmount(input.amount), ...(fee !== undefined && fee > 0n ? { fee: formatAmount(fee) } : {}) },
  };
}
