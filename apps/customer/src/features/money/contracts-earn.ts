import { z } from 'zod';
import { decimalSchema as money } from '../../shared/money';

export const poolSchema = z.object({
  id: z.string(),
  assetId: z.string(),
  kind: z.enum(['flexible', 'fixed']),
  name: z.string(),
  aprBps: z.number().int(),
  termDays: z.number().int().nullable(),
  minDeposit: money,
});
export const positionSchema = z.object({
  id: z.string(),
  poolId: z.string(),
  assetId: z.string(),
  principal: money,
  openedAt: z.string(),
  maturesAt: z.string().nullable(),
  rateAtOpenBps: z.number().int().nullable(),
  accruesFrom: z.string(),
  accrual: z.enum(['waiting', 'accruing', 'below_unit', 'unbonding']),
  autoRenew: z.boolean(),
  renewals: z.number().int().nonnegative(),
  nextPayoutOn: z.string().date().nullable(),
  unbondsAt: z.string().datetime({ offset: true }).nullable(),
  unbondingDays: z.number().int().positive().nullable(),
  staking: z.enum(['staked', 'unbonding', 'unbonded']).nullable(),
});
const poolFacts = {
  payoutEvery: z.literal('day'),
  compounding: z.literal('simple'),
  rewardAssetId: z.string(),
  yieldSource: z.literal('pool_reserve'),
  rateBands: z.array(z.object({ from: money, rateBps: z.number().int() })).nullable(),
  commissionBps: z.number().int().nullable(),
  capacity: money.nullable(),
  unbondingDays: z.number().int().positive().nullable(),
};
export const earnPoolSchema = poolSchema.extend(poolFacts);
export const earnPoolPageSchema = earnPoolSchema.extend({ status: z.enum(['open', 'closed']) });
export const rateHistorySchema = z.object({
  poolId: z.string(),
  currentBps: z.number().int(),
  changes: z.array(z.object({ rateBps: z.number().int(), effectiveAt: z.string(), reason: z.string().nullable() })),
  earlier: z.boolean(),
});

export const ruleSchema = z.object({
  id: z.string(),
  kind: z.enum(['threshold_sweep', 'dca', 'card_roundup']),
  assetId: z.string(),
  threshold: money.nullable(),
  targetPoolId: z.string().nullable(),
  targetSpaceId: z.string().nullable().optional(),
  buyAssetId: z.string().nullable(),
  amount: money.nullable(),
  cadence: z.enum(['daily', 'weekly', 'monthly']).nullable(),
  nextRunAt: z.string().nullable(),
  status: z.enum(['active', 'paused', 'cancelled']),
  createdAt: z.string(),
});

