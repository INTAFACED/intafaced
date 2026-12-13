import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { plan } from './bank-call-schemas.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const BANK_PLANS_LIST = defineProcedure({
  ...base,
  name: 'bank.plans.list',
  kind: 'query',
  path: 'plans.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  output: z.object({ plans: z.array(plan.extend({ blocker: z.literal('bank.plan_fee_unwired').nullable() })), current: plan }),
});
