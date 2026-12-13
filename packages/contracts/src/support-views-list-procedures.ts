import { defineProcedure, NO_INPUT } from './procedure.js';
import { supportViewListSchema } from './support.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_VIEWS_LIST = defineProcedure({
  ...base,
  name: 'support.viewsList',
  kind: 'query',
  path: 'viewsList',
  access: { caller: 'scope', scope: 'support:ops' },
  refusals: {},
  input: NO_INPUT,
  output: supportViewListSchema,
  outputChecks: {
    support_view_cap_holds: {
      at: ['output.personalCap', 'output.sharedCap'],
      says: 'a cap is a number or a missing setting, not both and not neither',
    },
  },
  samples: [{ verdict: 'accept' }],
});
