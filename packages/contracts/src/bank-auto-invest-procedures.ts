import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { amountString } from './bank-earn-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const autoInvestRuleOutput = z.object({
  id: z.string(),
  kind: z.enum(['threshold_sweep', 'dca', 'card_roundup']),
  assetId: assetIdSchema,
  threshold: amountString.nullable(),
  targetPoolId: z.string().nullable(),
  targetSpaceId: z.string().nullable(),
  buyAssetId: z.string().nullable(),
  amount: amountString.nullable(),
  cadence: z.enum(['daily', 'weekly', 'monthly']).nullable(),
  nextRunAt: z.string().nullable(),
  status: z.enum(['active', 'paused', 'cancelled']),
  createdAt: z.string(),
});

export const BANK_AUTO_INVEST_LIST = defineProcedure({
  ...base,
  name: 'bank.autoInvest.list',
  kind: 'query',
  path: 'autoInvest.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z
    .object({
      limit: z.number().int().min(1).max(200).optional(),
      targetSpaceId: z.string().guid().optional(),
    })
    .optional(),
  output: z.array(autoInvestRuleOutput),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_AUTO_INVEST_PAUSE = defineProcedure({
  ...base,
  name: 'bank.autoInvest.pause',
  kind: 'mutation',
  path: 'autoInvest.pause',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ ruleId: z.string().guid() }),
  output: autoInvestRuleOutput,
  samples: [
    { verdict: 'accept', input: { ruleId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_AUTO_INVEST_RESUME = defineProcedure({
  ...base,
  name: 'bank.autoInvest.resume',
  kind: 'mutation',
  path: 'autoInvest.resume',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ ruleId: z.string().guid() }),
  output: autoInvestRuleOutput,
  samples: [
    { verdict: 'accept', input: { ruleId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_AUTO_INVEST_CANCEL = defineProcedure({
  ...base,
  name: 'bank.autoInvest.cancel',
  kind: 'mutation',
  path: 'autoInvest.cancel',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ ruleId: z.string().guid() }),
  output: z.object({ ok: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { ruleId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_AUTO_INVEST_POLICY = defineProcedure({
  ...base,
  name: 'bank.autoInvest.policy',
  kind: 'query',
  path: 'autoInvest.policy',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    enabled: z.boolean(),
    convertWired: z.boolean(),
    dcaRequiresConvert: z.literal(true),
    inventsRates: z.literal(false),
  }),
  samples: [{ verdict: 'accept' }],
});
