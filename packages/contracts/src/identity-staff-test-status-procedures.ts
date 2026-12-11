import { defineProcedure, NO_INPUT } from './procedure.js';
import { staffTestStatusSchema } from './identity-staff.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_STAFF_TEST_STATUS = defineProcedure({
  ...base,
  name: 'identity.staffTestStatus',
  kind: 'query',
  path: 'staffTestStatus',
  access: { caller: 'signedIn' },
  refusals: {},
  input: NO_INPUT,
  output: staffTestStatusSchema,
  samples: [{ verdict: 'accept' }],
});
