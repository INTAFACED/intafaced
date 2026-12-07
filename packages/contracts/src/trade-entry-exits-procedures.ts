import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

/**
 * The stops and targets svc-trade holds for an entry order that still rests (svc-trade src/venue/entry-exits.ts): on a
 * venue that links no exits to an entry, our engine sets them on each part as it fills, whatever page is open. Saved
 * through `POST /api/v1/venue/protections` with `attachTo`. The read is our own record and asks the venue nothing.
 */

const refuse = (map: Record<string, 'BAD_REQUEST' | 'SERVICE_UNAVAILABLE'>): Refusals => Object.freeze(map);

export const entryExitSchema = z.object({
  id: z.string(),
  symbol: z.string(),
  kind: z.enum(['take_profit', 'stop_loss']),
  triggerPrice: z.string(),
  /** `waiting`: the entry still rests, or a filled part has no exit yet. `failed`: it was not set, for `failure`. */
  status: z.enum(['waiting', 'failed']),
  /** What the entry has filled that has no exit yet, as our engine last read it. */
  unprotected: z.string(),
  failure: z.string().nullable(),
});

const OWNER = '0x1111111111111111111111111111111111111111';

/** Every exit still waiting on this person's entries on `owner`'s venue account, and those that failed in the last day. */
export const ENTRY_EXITS_LIST = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.entryExits.list',
  kind: 'query',
  path: 'entryExits.list',
  // The trade jurisdiction as the venue's REST door runs it, the trading checks' clear counting.
  access: { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' },
  refusals: refuse({ 'trade.user_venue_off': 'SERVICE_UNAVAILABLE', 'trade.venue_request_invalid': 'BAD_REQUEST' }),
  input: z.object({ owner: z.string().max(64) }),
  output: z.object({ exits: z.array(entryExitSchema) }),
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: { owner: 7 } },
    { verdict: 'refuse', input: {} },
  ],
});
