import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString } from './bank-call-schemas.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_EARN_DEPOSIT = defineProcedure({
  ...base,
  name: 'bank.earn.deposit',
  kind: 'mutation',
  path: 'earn.deposit',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ poolId: z.string().guid(), amount: amountString, positionId: z.string().guid() }),
  output: z.object({ positionId: z.string(), maturesAt: z.string().nullable() }),
  samples: [
    {
      verdict: 'accept',
      input: { poolId: '11111111-1111-4111-8111-111111111111', amount: '1', positionId: '11111111-1111-4111-8111-111111111111' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_EARN_WITHDRAW = defineProcedure({
  ...base,
  name: 'bank.earn.withdraw',
  kind: 'mutation',
  path: 'earn.withdraw',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ positionId: z.string().guid(), unbond: z.boolean().optional() }),
  output: z.object({
    positionId: z.string(),
    principal: amountString,
    status: z.enum(['closed', 'unbonding']),
    unbondsAt: z.string().nullable(),
  }),
  samples: [
    { verdict: 'accept', input: { positionId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
