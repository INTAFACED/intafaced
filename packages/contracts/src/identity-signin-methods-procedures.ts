import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { methodsOutput } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_SIGNIN_METHODS = defineProcedure({
  ...base,
  name: 'identity.signinMethods',
  kind: 'query',
  path: 'signinMethods',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({}).strict().optional(),
  output: methodsOutput,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
