import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const refuse = (map: Record<string, 'BAD_REQUEST' | 'SERVICE_UNAVAILABLE'>): Refusals => Object.freeze(map);

export const entryExitSchema = z.object({
  id: z.string(),
  symbol: z.string(),
  kind: z.enum(['take_profit', 'stop_loss']),
  triggerPrice: z.string(),
  status: z.enum(['waiting', 'failed']),
  unprotected: z.string(),
  failure: z.string().nullable(),
  venueHolds: z.boolean().optional(),
  /** The venue's client id of the entry they are for. */
  entryId: z.string().optional(),
});

const OWNER = '0x1111111111111111111111111111111111111111';

export const ENTRY_EXITS_LIST = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.entryExits.list',
  kind: 'query',
  path: 'entryExits.list',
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
