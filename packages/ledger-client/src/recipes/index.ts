import { type Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { campaignRewardForfeit, campaignRewardLock } from './campaign-lock.js';
import { builderFeeEarn, builderFeeReceive } from './builder-fee.js';
import { ownFundsMove } from './own-funds.js';
import { campaignBudgetFund, rewardOwe, rewardPayOut, rewardReclaim } from './reward-owed.js';
import { feeShareBudgetFund, feeShareOwe, feeSharePayOut } from './fee-share-owed.js';
import { chargeCollect, chargeEarn } from './charge.js';
import { academyPurchase, academyPurchaseRefund } from './academy-purchase.js';
import { partnerFeeEarn, partnerFeeSettle } from './partner-fee.js';
import { partnerShareEarn, partnerShareReturn } from './partner-share.js';
import { merchantFeeEarn } from './merchant-fee.js';
import { feeGiveBackOwe, feeGiveBackPayOut } from './fee-giveback.js';
import { houseFees, rewardsEngine } from '../accounts.js';

export {
  OPERATOR_REVERSAL_MODULE,
  OPERATOR_REVERSAL_REASON,
  operatorReversalKey,
  operatorReverse,
  type OperatorReverseInput,
} from './operator-reverse.js';
export {
  BUILDER_FEE_MODULE,
  BUILDER_FEE_POT,
  builderFeeEarn,
  earnedBuilderFeeKey,
  builderFeePayoutKey,
  builderFeeReceive,
  type BuilderFeeEarnInput,
  type BuilderFeeReceiveInput,
} from './builder-fee.js';
export {
  OWN_FUNDS_MODULE,
  ownFundsMove,
  ownFundsMoveKey,
  ownFundsPlaceAccount,
  type OwnFundsMoveInput,
  type OwnFundsMoveCost,
  type OwnFundsPlace,
} from './own-funds.js';
export {
  REWARD_ASSET,
  REWARD_CEILING_UNSET,
  REWARD_CEILING_UNSET_CODE,
  REWARD_CEILING_EXCEEDED_CODE,
  RewardCeilingUnsetError,
  RewardCeilingExceededError,
  campaignBudgetAccount,
  rewardOwedAccount,
  type RewardCeiling,
} from './reward-owed.js';

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

function requirePositive(name: string, value: Amount): void {
  if (value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

export interface FeeSweepInput {
  windowId: string;
  sourceModule: string;
  assetId: string;
  amount: Amount;
}

export function sweepFeesToRewards(input: FeeSweepInput): PostRequest {
  requirePositive('fee sweep amount', input.amount);
  return {
    idempotencyKey: `token.fee.sweep:${input.windowId}:${input.sourceModule}:${input.assetId}`,
    module: 'token',
    reason: 'token.fee.swept',
    meta: { windowId: input.windowId, sourceModule: input.sourceModule },
    entries: [credit(houseFees(input.sourceModule, input.assetId), input.amount), debit(rewardsEngine(input.assetId), input.amount)],
  };
}

export * from './campaign-lock.js';
export * from './reward-owed.js';
export * from './fee-share-owed.js';
export * from './charge.js';
export * from './academy-purchase.js';
export * from './partner-fee.js';
export * from './partner-share.js';
export * from './merchant-fee.js';
export * from './fee-giveback.js';

export const recipes = {
  builderFeeEarn,
  builderFeeReceive,
  ownFundsMove,
  campaignBudgetFund,
  rewardOwe,
  rewardPayOut,
  rewardReclaim,
  feeShareBudgetFund,
  feeShareOwe,
  feeSharePayOut,
  chargeEarn,
  chargeCollect,
  academyPurchase,
  academyPurchaseRefund,
  partnerFeeEarn,
  partnerFeeSettle,
  partnerShareEarn,
  partnerShareReturn,
  merchantFeeEarn,
  feeGiveBackOwe,
  feeGiveBackPayOut,
  sweepFeesToRewards,
  campaignRewardLock,
  campaignRewardForfeit,
} as const;

export type RecipeName = keyof typeof recipes;
