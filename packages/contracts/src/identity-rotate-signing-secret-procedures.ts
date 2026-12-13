import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { optionalFactorProof } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_ROTATE_SIGNING_SECRET = defineProcedure({
  ...base,
  name: 'identity.rotateSigningSecret',
  kind: 'mutation',
  path: 'rotateSigningSecret',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ keyId: z.string().guid(), factorProof: optionalFactorProof }),
  output: z.object({ id: z.string().guid(), signingSecret: z.string() }),
  samples: [
    { verdict: 'accept', input: { keyId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
