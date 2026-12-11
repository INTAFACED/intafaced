import { parseAmount, recipes, type PostRequest } from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { planPplns, type PplnsInput } from './pplns.js';
import { EMISSION_UNPUBLISHED, EPOCH_UNSET } from './window-store.js';

export function miningPayoutRewardId(windowId: string, minerId: string): string {
  return `mining:pplns:${windowId}:${minerId}`;
}

export function miningPayoutIdempotencyKey(windowId: string, minerId: string): string {
  return `reward:${miningPayoutRewardId(windowId, minerId)}`;
}

export function buildPayoutRecipes(input: PplnsInput): PostRequest[] {
  const plan = planPplns(input);
  return plan.payouts.map((payout) =>
    recipes.rewardPay({
      rewardId: miningPayoutRewardId(plan.windowId, payout.minerId),
      userId: payout.minerId,
      assetId: plan.assetId,
      amount: parseAmount(payout.amount),
      reason: 'mining.pplns.payout',
    }),
  );
}

export async function postPayouts(ledger: RecipePoster, input: PplnsInput): Promise<void> {
  const epoch = input.epoch;
  if (typeof epoch !== 'number' || !Number.isInteger(epoch) || epoch < 0) throw new Error(EPOCH_UNSET);
  parseAmount(input.reward);
  buildPayoutRecipes(input);
  void ledger;
  throw new Error(EMISSION_UNPUBLISHED);
}
