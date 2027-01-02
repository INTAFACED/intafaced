import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const OWNER = '0x1111111111111111111111111111111111111111';

/**
 * They leave their trades alone. `watching`: how everything stands now is kept, and they hear once when it stops being true. `not_covered`: a trade has no
 * stop for all of it, so there is nothing to promise. `not_linked`: we don't look after that account for them.
 */
export const WALK_AWAY_START = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.walkAway.start',
  kind: 'mutation',
  path: 'walkAway.start',
  access: { caller: 'scope', scope: 'trade:write', keys: 'never', check: 'venueTradeClear' },
  refusals: Object.freeze({
    'trade.walk_away_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.walk_away_request_invalid': 'BAD_REQUEST',
  }) satisfies Refusals,
  input: z.object({ owner: z.string().max(64) }),
  output: z.object({ state: z.enum(['watching', 'not_covered', 'not_linked']), since: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: {} },
  ],
});
