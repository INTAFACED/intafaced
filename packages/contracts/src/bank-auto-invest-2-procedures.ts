import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString } from './bank-call-schemas.js';
import { autoInvestRuleOutput } from './bank-auto-invest-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const BANK_AUTO_INVEST_CREATE_ROUND_UP = defineProcedure({
  ...base,
  name: 'bank.autoInvest.createRoundUp',
  kind: 'mutation',
  path: 'autoInvest.createRoundUp',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  input: z.object({
    assetId: assetIdSchema.min(1).max(16),
    granularity: amountString,
    targetSpaceId: z.string().guid(),
  }),
  output: autoInvestRuleOutput,
  samples: [
    { verdict: 'accept', input: { assetId: 'USDC', granularity: '1', targetSpaceId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
