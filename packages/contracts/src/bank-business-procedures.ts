import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString } from './bank-earn-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const businessAccountOutput = z.object({
  id: z.string(),
  name: z.string(),
  assetId: assetIdSchema,
  spendThreshold: amountString,
  status: z.enum(['active', 'closed']),
  createdAt: z.string(),
});

export const BANK_BUSINESS_LIST = defineProcedure({
  ...base,
  name: 'bank.business.list',
  kind: 'query',
  path: 'business.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  input: z
    .object({
      limit: z.number().int().min(1).max(200).optional(),
    })
    .optional(),
  output: z.array(businessAccountOutput),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
