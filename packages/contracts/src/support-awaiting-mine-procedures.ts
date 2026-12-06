import { defineProcedure, NO_INPUT } from './procedure.js';
import { supportAwaitingMineSchema } from './support-awaiting.js';

/** Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends. */
/** svc-support `.*`, one record per call: svc-support mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

/** How many of the caller's own requests wait on their reply, and the one that has waited longest. */
export const SUPPORT_AWAITING_MINE = defineProcedure({
  ...base,
  name: 'support.awaitingMine',
  kind: 'query',
  path: 'awaitingMine',
  access: { caller: 'scope', scope: 'support:read' },
  refusals: {},
  input: NO_INPUT,
  output: supportAwaitingMineSchema,
  outputChecks: {
    support_awaiting_mine_holds: {
      at: 'output',
      says: 'support.awaiting: a count above zero names its longest-waiting request, and zero names none',
    },
  },
  samples: [{ verdict: 'accept' }],
});
