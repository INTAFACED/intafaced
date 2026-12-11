import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountSchema, assetIdSchema, depositView } from './pay-call-schemas.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_DEPOSIT_CREDIT = defineProcedure({
  ...base,
  name: 'pay.deposit.credit',
  kind: 'mutation',
  path: 'deposit.credit',
  access: { caller: 'scope', scope: 'admin:treasury' },
  refusals: {},
  input: z.object({
    userId: z.string().guid(),
    assetId: assetIdSchema,
    amount: amountSchema,
    railId: z.string().min(1),
    railRef: z.string().min(1).max(200),
    confirmOperatorId: z.string().max(128).nullish(),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  }),
  output: depositView.extend({ confirmOperatorId: z.string() }),
  samples: [
    {
      verdict: 'accept',
      input: { userId: '11111111-1111-4111-8111-111111111111', assetId: 'USDC', amount: '1', railId: 'USDC', railRef: 'USDC' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});
