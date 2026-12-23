import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString } from './bank-earn-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const autoInvestRuleOutput = z.object({
  id: z.string(),
  kind: z.enum(['card_roundup']),
  assetId: assetIdSchema,
  targetSpaceId: z.string().nullable(),
  amount: amountString.nullable(),
  status: z.enum(['active', 'paused', 'cancelled']),
  createdAt: z.string(),
});

export const BANK_AUTO_INVEST_LIST = defineProcedure({
  ...base,
  name: 'bank.autoInvest.list',
  kind: 'query',
  path: 'autoInvest.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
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

export const BANK_AUTO_INVEST_CANCEL = defineProcedure({
  ...base,
  name: 'bank.autoInvest.cancel',
  kind: 'mutation',
  path: 'autoInvest.cancel',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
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
  output: z.object({
    enabled: z.boolean(),
  }),
});
