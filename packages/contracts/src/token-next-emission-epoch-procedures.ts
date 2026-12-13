import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-token', module: 'token', transport: 'trpc', refusals: {} } as const;

export const TOKEN_NEXT_EMISSION_EPOCH = defineProcedure({
  ...base,
  name: 'token.nextEmissionEpoch',
  kind: 'query',
  path: 'nextEmissionEpoch',
  access: { caller: 'scope', scope: 'token:read' },
  output: z.object({ epoch: z.number().int().nonnegative() }),
});
