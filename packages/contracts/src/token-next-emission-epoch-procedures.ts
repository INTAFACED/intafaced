import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-token', module: 'token', transport: 'trpc' } as const;

export const TOKEN_NEXT_EMISSION_EPOCH = defineProcedure({
  ...base,
  name: 'token.nextEmissionEpoch',
  kind: 'query',
  path: 'nextEmissionEpoch',
  access: { caller: 'scope', scope: 'token:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ epoch: z.number().int().nonnegative() }),
  samples: [{ verdict: 'accept' }],
});
