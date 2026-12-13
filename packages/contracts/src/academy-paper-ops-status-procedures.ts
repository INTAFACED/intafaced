import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { PAPER_OPS_ENV_KEY, PAPER_OPS_FLAG_ID, SIMULATED_VENUE } from './academy-call-schemas.js';

const base = { service: 'svc-academy', module: 'academy', transport: 'trpc', refusals: {} } as const;

export const ACADEMY_PAPER_OPS_STATUS = defineProcedure({
  ...base,
  name: 'academy.paperOpsStatus',
  kind: 'query',
  path: 'paperOpsStatus',
  access: { caller: 'scope', scope: 'academy:read', module: 'academy' },
  output: z.object({
    enabled: z.boolean(),
    flagId: z.literal(PAPER_OPS_FLAG_ID),
    envKey: z.literal(PAPER_OPS_ENV_KEY),
    liveTradeUnaffected: z.literal(true),
    simulated: z.literal(true),
    venue: z.literal(SIMULATED_VENUE),
    realMoney: z.literal(false),
  }),
});
