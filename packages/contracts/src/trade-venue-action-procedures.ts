import { z } from 'zod';
import { defineProcedure } from './procedure.js';

/**
 * What became of an action whose answer never came back. `never_sent`: our service hadn't sent it, and has withdrawn it, so
 * it can't go out later. `waiting`: it went out and the exchange hasn't answered; after `landsBefore` the exchange can no
 * longer take it.
 */
export const venueActionSettledSchema = z.object({
  state: z.enum(['accepted', 'refused', 'never_sent', 'waiting']),
  detail: z.string().nullable(),
  landsBefore: z.string().nullable(),
});
export type VenueActionSettled = z.infer<typeof venueActionSettledSchema>;

export const VENUE_ACTION_SETTLE = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.venueAction.settle',
  kind: 'mutation',
  path: 'venueAction.settle',
  access: { caller: 'scope', scope: 'trade:write', check: 'venueTradeClear' },
  refusals: {
    'trade.user_venue_off': 'SERVICE_UNAVAILABLE',
    'trade.venue_request_invalid': 'BAD_REQUEST',
    'trade.venue_action_unknown': 'NOT_FOUND',
  },
  input: z.object({ actionKey: z.string().min(1).max(300) }),
  output: venueActionSettledSchema,
  samples: [
    { verdict: 'accept', input: { actionKey: 'order:0x1111111111111111111111111111111111111111:ETH-PERP:test-0001:entry' } },
    { verdict: 'refuse', input: { actionKey: 7 } },
    { verdict: 'refuse', input: {} },
  ],
});
