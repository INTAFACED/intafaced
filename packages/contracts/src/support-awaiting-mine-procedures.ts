import { defineProcedure, NO_INPUT } from './procedure.js';
import { supportAwaitingMineSchema } from './support-awaiting.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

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
