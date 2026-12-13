import { z } from 'zod';
import { defineProcedure, NO_INPUT, type Refusals } from './procedure.js';

const base = { service: 'svc-execution', module: 'execution', transport: 'trpc' } as const;

const NONE: Refusals = Object.freeze({});

export const EXECUTION_SPINE = defineProcedure({
  ...base,
  name: 'execution.spine',
  kind: 'query',
  path: 'execution.spine',
  access: { caller: 'scope', scope: 'admin:read', module: 'execution' },
  refusals: NONE,
  input: NO_INPUT,
  output: z.object({
    doors: z.array(
      z.object({ id: z.string(), module: z.string(), kind: z.string(), inventsQuotes: z.literal(false), callerSubmit: z.boolean() }),
    ),
    sorUsesVenueAdapterPlanRoute: z.boolean(),
    externalOnly: z.boolean(),
    houseInternalRefuse: z.boolean(),
  }),
  samples: [{ verdict: 'accept' }],
});
