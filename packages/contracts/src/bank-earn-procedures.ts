import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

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
  refusals: {},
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

export const BANK_EARN_POOL = defineProcedure({
  ...base,
  name: 'bank.earn.pool',
  kind: 'query',
  path: 'earn.pool',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ poolId: z.string().guid() }),
  output: z.object({
    id: z.string(),
    assetId: assetIdSchema,
    kind: z.enum(['flexible', 'fixed']),
    name: z.string(),
    aprBps: z.number().int(),
    termDays: z.number().int().nullable(),
    minDeposit: amountString,
    status: z.enum(['open', 'closed']),
    statusRevision: z.number().int(),
    ...poolFacts,
  }),
  samples: [
    { verdict: 'accept', input: { poolId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_EARN_RATE_HISTORY = defineProcedure({
  ...base,
  name: 'bank.earn.rateHistory',
  kind: 'query',
  path: 'earn.rateHistory',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({
    poolId: z.string().guid(),
    limit: z.number().int().min(1).max(200).optional(),
    before: z.string().datetime({ offset: true }).optional(),
  }),
  output: z.object({
    poolId: z.string(),
    currentBps: z.number().int(),
    changes: z.array(z.object({ rateBps: z.number().int(), effectiveAt: z.string(), reason: z.string().nullable() })),
    earlier: z.boolean(),
  }),
  samples: [
    { verdict: 'accept', input: { poolId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_EARN_POSITIONS = defineProcedure({
  ...base,
  name: 'bank.earn.positions',
  kind: 'query',
  path: 'earn.positions',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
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

export const BANK_EARN_RISK_DISCLOSURE = defineProcedure({
  ...base,
  name: 'bank.earn.riskDisclosure',
  kind: 'query',
  path: 'earn.riskDisclosure',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ slashing: z.string(), ownership: z.string() }),
  samples: [{ verdict: 'accept' }],
});

export const BANK_EARN_INTEREST_HISTORY = defineProcedure({
  ...base,
  name: 'bank.earn.interestHistory',
  kind: 'query',
  path: 'earn.interestHistory',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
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

export const BANK_EARN_SET_AUTO_RENEW = defineProcedure({
  ...base,
  name: 'bank.earn.setAutoRenew',
  kind: 'mutation',
  path: 'earn.setAutoRenew',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ positionId: z.string().guid(), on: z.boolean() }),
  output: z.object({ positionId: z.string(), autoRenew: z.boolean(), maturesAt: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: { positionId: '11111111-1111-4111-8111-111111111111', on: true } },
    { verdict: 'refuse', input: 42 },
  ],
});
