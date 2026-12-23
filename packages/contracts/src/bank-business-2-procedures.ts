import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString, businessAccountOutput } from './bank-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const BANK_BUSINESS_CREATE = defineProcedure({
  ...base,
  name: 'bank.business.create',
  kind: 'mutation',
  path: 'business.create',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: z.object({
    accountId: z.string().guid(),
    name: z.string().min(1).max(128),
    assetId: assetIdSchema.min(1).max(16),
    spendThreshold: amountString,
  }),
  output: businessAccountOutput,
  samples: [
    { verdict: 'accept', input: { accountId: '11111111-1111-4111-8111-111111111111', name: 'USDC', assetId: 'USDC', spendThreshold: '1' } },
    { verdict: 'refuse', input: 42 },
  ],
});
