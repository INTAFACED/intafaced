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

export const ruleSchema = z.object({
  id: z.string(),
  kind: z.enum(['card_roundup']),
  assetId: z.string(),
  targetSpaceId: z.string().nullable().optional(),
  amount: money.nullable(),
  status: z.enum(['active', 'paused', 'cancelled']),
  createdAt: z.string(),
});
