import { defineProcedure, NO_INPUT } from './procedure.js';
import { accountStatusSchema } from './identity-account-status.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_ACCOUNT_STATUS_MINE = defineProcedure({
  ...base,
  name: 'identity.accountStatus.mine',
  kind: 'query',
  path: 'accountStatus.mine',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: accountStatusSchema,
  samples: [{ verdict: 'accept' }],
});
