import { formatAmount, type Amount } from '@intafaced/ledger-client';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';

export function futuresLockCall(input: { positionId: string; userId: string; assetId: string; amount: Amount }): PostRecipeCall {
  return { recipe: 'futuresMarginLock', input: { ...input, amount: formatAmount(input.amount) } };
}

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

export function futuresOrderReleaseCall(input: {
  orderId: string;
  userId: string;
  assetId: string;
  amount: Amount;
  sequence: number;
}): PostRecipeCall {
  return { recipe: 'futuresOrderMarginRelease', input: { ...input, amount: formatAmount(input.amount) } };
}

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
