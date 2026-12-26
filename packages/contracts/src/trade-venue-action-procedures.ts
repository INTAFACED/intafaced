import { z } from 'zod';
import { defineProcedure } from './procedure.js';

/**
 * What became of an action whose answer never came back. `never_sent`: our service hadn't sent it and has withdrawn it, so
 * it can't go out later. `lapsed`: it went out, the exchange shows no order of it, and its deadline there is over.
 * `waiting`: it may still arrive. `elsewhere`: it was signed for an exchange that this service no longer trades on, so nobody
 * here will ever learn what became of it.
 */
export const venueActionSettledSchema = z.object({
  state: z.enum(['accepted', 'refused', 'never_sent', 'lapsed', 'waiting', 'elsewhere']),
  detail: z.string().nullable(),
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

/** `free`: it holds no market any more. `sent`: it was signed, so the exchange may have it, and only its answer frees the market. */
export const venueActionReleasedSchema = z.object({ state: z.enum(['free', 'sent']) });
export type VenueActionReleased = z.infer<typeof venueActionReleasedSchema>;

/** The person gave up an action that was made ready and never sent, so its market is free for the next one at once. */
export const VENUE_ACTION_RELEASE = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.venueAction.release',
  kind: 'mutation',
  path: 'venueAction.release',
  access: { caller: 'scope', scope: 'trade:write', check: 'venueTradeClear' },
  refusals: {
    'trade.user_venue_off': 'SERVICE_UNAVAILABLE',
    'trade.venue_request_invalid': 'BAD_REQUEST',
    'trade.venue_action_unknown': 'NOT_FOUND',
  },
  input: z.object({ actionKey: z.string().min(1).max(300) }),
  output: venueActionReleasedSchema,
  samples: [
    { verdict: 'accept', input: { actionKey: 'order:0x1111111111111111111111111111111111111111:ETH-PERP:test-0001:close' } },
    { verdict: 'refuse', input: { actionKey: '' } },
    { verdict: 'refuse', input: {} },
  ],
});
