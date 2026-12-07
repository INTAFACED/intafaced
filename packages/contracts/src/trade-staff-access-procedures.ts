import { defineProcedure } from './procedure.js';
import { staffAccessMineInputSchema, staffAccessMineOutputSchema } from './staff-access.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-trade `staffAccess.*`, one record per call: svc-trade mounts each (`mountRecord`) and every app caller calls it by its record. */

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
