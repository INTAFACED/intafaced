import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const decimal = z.string().regex(/^[0-9]+(\.[0-9]+)?$/);
const refuse = (map: Record<string, 'BAD_REQUEST' | 'SERVICE_UNAVAILABLE'>): Refusals => Object.freeze(map);

/** The most steps of one answer. Where there are more, the newest are told and `more` says so. */
export const VENUE_OWN_ACTIONS_MOST = 200;

const order = z.object({
  /** The order's own id at the exchange, as its fills and the lists of open and past orders name it. */
  venueClientOrderId: z.string().min(1),
  side: z.enum(['buy', 'sell']),
  type: z.enum(['limit', 'market']),
  amount: decimal,
  /** For a market order the worst price it took, never the price it got. */
  price: decimal,
  reduceOnly: z.boolean(),
  trigger: z.object({ price: decimal, role: z.enum(['take_profit', 'stop_loss']) }).nullable(),
  /** The entry this stop or target waits for. */
  parentClientOrderId: z.string().min(1).nullable(),
});
export const venueOwnActionSchema = z.object({
  /** The key it was sent under. What one press sent shares all of it but the last part. */
  key: z.string().min(1),
  /** When it was signed, so when it could first reach the exchange. */
  at: z.iso.datetime(),
  symbol: z.string().min(1),
  /** `unanswered`: it was signed, and nobody knows yet whether it arrived. */
  state: z.enum(['accepted', 'refused', 'unanswered']),
  refusal: z.object({ code: z.string().min(1), detail: z.string() }).nullable(),
  did: z.discriminatedUnion('what', [
    z.object({ what: z.literal('order'), order, /** The order whose place it takes. */ replaces: z.string().min(1).nullable() }),
    z.object({ what: z.literal('amend'), venueClientOrderId: z.string().min(1), amount: decimal, price: decimal }),
    z.object({ what: z.literal('move trigger'), venueClientOrderId: z.string().min(1), price: decimal }),
    z.object({ what: z.literal('cancel'), venueClientOrderId: z.string().min(1) }),
    z.object({ what: z.literal('leverage'), leverageBps: z.number().int().positive(), marginMode: z.enum(['cross', 'isolated']) }),
    z.object({ what: z.literal('margin'), direction: z.enum(['add', 'remove']), amount: decimal }),
  ]),
});
export type VenueOwnAction = z.infer<typeof venueOwnActionSchema>;

export const venueOwnActionsSchema = z.object({
  /** The oldest first. */
  actions: z.array(venueOwnActionSchema),
  more: z.boolean(),
  asOf: z.iso.datetime(),
});
export type VenueOwnActions = z.infer<typeof venueOwnActionsSchema>;

const OWNER = '0x1111111111111111111111111111111111111111';

/** Everything the person who asks signed through us in one market: orders, stops, targets, cancels, leverage and margin, each with its answer. */
export const VENUE_OWN_ACTIONS_LIST = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.venueOwnActions.list',
  kind: 'query',
  path: 'venueOwnActions.list',
  access: { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' },
  refusals: refuse({ 'trade.user_venue_off': 'SERVICE_UNAVAILABLE', 'trade.venue_request_invalid': 'BAD_REQUEST' }),
  input: z.object({
    owner: z.string().max(64),
    symbol: z.string().min(1).max(64),
    since: z.iso.datetime(),
    /** For what is over: the newest actions of that time, whatever came after it. */
    until: z.iso.datetime().optional(),
  }),
  output: venueOwnActionsSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, symbol: 'BTC-PERP', since: '2026-12-24T00:00:00.000Z' } },
    {
      verdict: 'accept',
      input: { owner: OWNER, symbol: 'BTC-PERP', since: '2026-12-24T00:00:00.000Z', until: '2026-12-24T09:00:00.000Z' },
    },
    { verdict: 'refuse', input: { owner: OWNER, symbol: 'BTC-PERP', since: 'yesterday' } },
    { verdict: 'refuse', input: { owner: OWNER } },
  ],
});
