import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { clientRequestId, methodsOutput, stepUpApprovalId } from './identity-call-schemas.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_UNLINK_SIGNIN_METHOD = defineProcedure({
  ...base,
  name: 'identity.unlinkSigninMethod',
  kind: 'mutation',
  path: 'unlinkSigninMethod',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({ method: z.string().min(1).max(64), clientRequestId, stepUpApprovalId }).strict(),
  output: methodsOutput,
  samples: [
    { verdict: 'accept', input: { method: 'USDC', clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
