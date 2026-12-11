import { defineProcedure } from './procedure.js';
import { payHaltStatusInputSchema, payHaltStatusSchema } from './pay-halts.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_PAY_HALTS_STATUS = defineProcedure({
  ...base,
  name: 'pay.payHalts.status',
  kind: 'query',
  path: 'payHalts.status',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: payHaltStatusInputSchema,
  output: payHaltStatusSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
