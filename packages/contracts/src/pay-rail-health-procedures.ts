import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { RAIL_CAPABILITIES, RAIL_MODES } from './pay-call-schemas.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_RAIL_HEALTH = defineProcedure({
  ...base,
  name: 'pay.railHealth',
  kind: 'query',
  path: 'railHealth',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(
    z.object({
      id: z.string(),
      capabilities: z.array(z.enum(RAIL_CAPABILITIES)),
      mode: z.enum(RAIL_MODES),
      usable: z.boolean(),
      healthy: z.boolean(),
      latencyMs: z.number(),
      reason: z.string().optional(),
    }),
  ),
  samples: [{ verdict: 'accept' }],
});
