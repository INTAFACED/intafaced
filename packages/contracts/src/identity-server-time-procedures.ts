import { defineProcedure, NO_INPUT } from './procedure.js';
import { serverTimeSchema } from './identity.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_SERVER_TIME = defineProcedure({
  ...base,
  name: 'identity.serverTime',
  kind: 'query',
  path: 'serverTime',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: serverTimeSchema,
  samples: [{ verdict: 'accept' }],
});
