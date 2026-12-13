import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { decideInputSchema, getInputSchema, listInputSchema, requestViewSchema } from './pay-call-schemas.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc', refusals: {} } as const;

export const PAY_WITHDRAWAL_APPROVAL_LIST = defineProcedure({
  ...base,
  name: 'pay.withdrawalApproval.list',
  kind: 'query',
  path: 'withdrawalApproval.list',
  access: { caller: 'scope', scope: 'trade:read', module: 'ledger' },
  input: listInputSchema,
  output: z.array(requestViewSchema),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_WITHDRAWAL_APPROVAL_GET = defineProcedure({
  ...base,
  name: 'pay.withdrawalApproval.get',
  kind: 'query',
  path: 'withdrawalApproval.get',
  access: { caller: 'scope', scope: 'trade:read', module: 'ledger' },
  input: getInputSchema,
  output: requestViewSchema,
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_WITHDRAWAL_APPROVAL_CANCEL = defineProcedure({
  ...base,
  name: 'pay.withdrawalApproval.cancel',
  kind: 'mutation',
  path: 'withdrawalApproval.cancel',
  access: { caller: 'scope', scope: 'trade:write', module: 'ledger' },
  input: decideInputSchema,
  output: requestViewSchema,
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
