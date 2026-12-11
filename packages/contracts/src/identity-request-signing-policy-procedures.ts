import { defineProcedure, NO_INPUT } from './procedure.js';
import { requestSigningPolicySchema } from './api-keys.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_REQUEST_SIGNING_POLICY = defineProcedure({
  ...base,
  name: 'identity.requestSigningPolicy',
  kind: 'query',
  path: 'requestSigningPolicy',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: requestSigningPolicySchema,
  samples: [{ verdict: 'accept' }],
});
