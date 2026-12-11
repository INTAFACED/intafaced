import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc' } as const;

export const ACADEMY_AMBASSADOR_PAY_PLANE = defineProcedure({
  ...base,
  name: 'academy.ambassadorPayPlane',
  kind: 'query',
  path: 'ambassadorPayPlane',
  access: { caller: 'scope', scope: 'admin:read', module: 'academy' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    ifcPayEnabled: z.literal(false),
    revenueShareEnabled: z.literal(false),
    ifcRateAuthorityPublished: z.boolean(),
    revenueShareRateAuthorityPublished: z.boolean(),
    ifcPayQuoteEnabled: z.boolean(),
    revenueShareQuoteEnabled: z.boolean(),
    classM: z.literal(true),
    residualIfcPay: z.string(),
    residualRevenueShare: z.string(),
  }),
  samples: [{ verdict: 'accept' }],
});
