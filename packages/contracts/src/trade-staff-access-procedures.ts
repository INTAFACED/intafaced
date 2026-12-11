import { defineProcedure } from './procedure.js';
import { staffAccessMineInputSchema, staffAccessMineOutputSchema } from './staff-access.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const TRADE_STAFF_ACCESS_MINE = defineProcedure({
  ...base,
  name: 'trade.staffAccess.mine',
  kind: 'query',
  path: 'staffAccess.mine',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: {},
  input: staffAccessMineInputSchema,
  output: staffAccessMineOutputSchema,
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});
