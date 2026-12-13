import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc', refusals: {} } as const;

export const ACADEMY_AMBASSADOR_PAY_PLANE = defineProcedure({
  ...base,
  name: 'academy.ambassadorPayPlane',
  kind: 'query',
  path: 'ambassadorPayPlane',
  access: { caller: 'scope', scope: 'admin:read', module: 'academy' },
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
});
