import { defineProcedure } from './procedure.js';
import { stateOut, approval } from './identity-call-schemas.js';
import { z } from 'zod';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc', refusals: {} } as const;

export const IDENTITY_AUTH_KEYS_STATE = defineProcedure({
  ...base,
  name: 'identity.authKeys.state',
  kind: 'query',
  path: 'authKeys.state',
  access: { caller: 'founder' },
  output: stateOut,
});

export const IDENTITY_AUTH_KEYS_ROTATE = defineProcedure({
  ...base,
  name: 'identity.authKeys.rotate',
  kind: 'mutation',
  path: 'authKeys.rotate',
  access: { caller: 'founder' },
  input: z.object({ keyId: z.string().min(1).max(32), ...approval }).strict(),
  output: stateOut,
  samples: [
    { verdict: 'accept', input: { keyId: 'USDC', approvalId: 'USDC', operationId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_AUTH_KEYS_REMOVE_OLD = defineProcedure({
  ...base,
  name: 'identity.authKeys.removeOld',
  kind: 'mutation',
  path: 'authKeys.removeOld',
  access: { caller: 'founder' },
  input: z.object(approval).strict(),
  output: stateOut,
  samples: [
    { verdict: 'accept', input: { approvalId: 'USDC', operationId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
