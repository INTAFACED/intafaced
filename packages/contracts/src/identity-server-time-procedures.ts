import { defineProcedure } from './procedure.js';
import { serverTimeSchema } from './identity.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc', refusals: {} } as const;

export const IDENTITY_SERVER_TIME = defineProcedure({
  ...base,
  name: 'identity.serverTime',
  kind: 'query',
  path: 'serverTime',
  access: { caller: 'public' },
  output: serverTimeSchema,
});
