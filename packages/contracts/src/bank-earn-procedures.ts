import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const amountString = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amount must be an unsigned decimal string (max 18dp)');

export const poolFacts = {
  payoutEvery: z.literal('day'),
  compounding: z.literal('simple'),
  rewardAssetId: z.string(),
  yieldSource: z.literal('pool_reserve'),
  rateBands: z.array(z.object({ from: amountString, rateBps: z.number().int() })).nullable(),
  commissionBps: z.number().int().nullable(),
  capacity: amountString.nullable(),
  unbondingDays: z.number().int().nullable(),
};

export const BANK_EARN_POOLS = defineProcedure({
  ...base,
  name: 'bank.earn.pools',
  kind: 'query',
  path: 'earn.pools',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  input: z.object({
    assetId: assetIdSchema.min(1).max(16).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.array(
    z.object({
      id: z.string(),
      assetId: assetIdSchema,
      kind: z.enum(['flexible', 'fixed']),
      name: z.string(),
      aprBps: z.number().int(),
      termDays: z.number().int().nullable(),
      minDeposit: amountString,
      ...poolFacts,
    }),
  ),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_EARN_POSITIONS = defineProcedure({
  ...base,
  name: 'bank.earn.positions',
  kind: 'query',
  path: 'earn.positions',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  input: z
    .object({
      limit: z.number().int().min(1).max(200).optional(),
      poolId: z.string().guid().optional(),
    })
    .optional(),
  output: z.array(
    z.object({
      id: z.string(),
      poolId: z.string(),
      assetId: assetIdSchema,
      principal: amountString,
      openedAt: z.string(),
      maturesAt: z.string().nullable(),
      rateAtOpenBps: z.number().int().nullable(),
      accruesFrom: z.string(),
      accrual: z.enum(['waiting', 'accruing', 'unbonding', 'below_unit']),
      autoRenew: z.boolean(),
      renewals: z.number().int(),
      nextPayoutOn: z.string().nullable(),
      staking: z.enum(['staked', 'unbonding', 'unbonded']).nullable(),
      unbondingStartedAt: z.string().nullable(),
      unbondsAt: z.string().nullable(),
      unbondingDays: z.number().int().nullable(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_EARN_INTEREST_HISTORY = defineProcedure({
  ...base,
  name: 'bank.earn.interestHistory',
  kind: 'query',
  path: 'earn.interestHistory',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  input: z.object({
    poolId: z.string().guid(),
    limit: z.number().int().min(1).max(200).optional(),
    before: z.string().date().optional(),
  }),
  output: z.object({
    days: z.array(z.object({ date: z.string(), rateBps: z.number().int(), amount: amountString, ledgerTxId: z.string() })),
    total: amountString,
    unitemisedDays: z.number().int(),
  }),
  samples: [
    { verdict: 'accept', input: { poolId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
