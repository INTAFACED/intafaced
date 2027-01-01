import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const decimal = z.string().regex(/^[0-9]+(\.[0-9]+)?$/);
const refusals: Refusals = Object.freeze({ 'trade.user_venue_off': 'SERVICE_UNAVAILABLE' });

/** One of the person's own accounts at the exchange. `subAccount`: null for their first one. */
const account = z.object({ venueId: z.string().min(1), owner: z.string().min(1), subAccount: z.string().min(1).nullable() });

export const endedStopSchema = z.object({
  id: z.string().min(1),
  account,
  symbol: z.string().min(1),
  /** What stands open without it: a trade up, a trade down, or a coin they own. */
  holds: z.enum(['long', 'short', 'coin']),
  /** As much of it as is still held and has no other stop. */
  size: decimal,
  /** The price it stood at. */
  price: decimal,
  /** What the trade was opened at. Null for a coin: the exchange keeps no such price for one. */
  entryPrice: decimal.nullable(),
  endedAt: z.iso.datetime(),
});
export type EndedStop = z.infer<typeof endedStopSchema>;

export const openingOrderSchema = z.object({
  account,
  venueOrderId: z.string().min(1).nullable(),
  /** What a cancel names it by. */
  venueClientOrderId: z.string().min(1).nullable(),
  symbol: z.string().min(1),
  side: z.enum(['buy', 'sell']),
  /** What is still open of it. */
  size: decimal,
  price: decimal,
  /** It waits until the market reaches this price. */
  triggerPrice: decimal.nullable(),
  /** Its stop was to be set by us once it fills, and can't be while the account is frozen: what it opens would stand without one. */
  stopCannotFollow: z.boolean(),
});
export type OpeningOrder = z.infer<typeof openingOrderSchema>;

export const keptStopSchema = z.object({
  id: z.string().min(1),
  account,
  symbol: z.string().min(1),
  /** The most it sells. */
  size: decimal,
  /** The price it stands at. */
  price: decimal,
});
export type KeptStop = z.infer<typeof keptStopSchema>;

export const venueFreezeLeftSchema = z.object({
  /** What the last freeze ended and nothing has taken the place of, as long as what it protected is still held. The largest size of a market first. */
  stops: z.array(endedStopSchema),
  /** Orders at the exchange that could still open something. A freeze takes back only what we send by ourselves. */
  orders: z.array(openingOrderSchema),
  /** Stops on a coin that go on in a freeze: each has stood as it is now for more than a day. It only sells that coin into dollars on the same account. */
  keeps: z.array(keptStopSchema),
  /** Accounts nobody could read just now: nothing is known about them, so an empty list isn't "nothing" while one stands here. */
  unread: z.array(account),
  asOf: z.iso.datetime(),
});
export type VenueFreezeLeft = z.infer<typeof venueFreezeLeftSchema>;

/** What a freeze leaves standing for the person who asks: trades and coins whose stop it ended, orders that can still fill, and the stops on a coin that go on. */
export const VENUE_FREEZE_LEFT = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.venueFreeze.left',
  kind: 'query',
  path: 'venueFreeze.left',
  access: { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' },
  refusals,
  input: z.object({}).strict().optional(),
  output: venueFreezeLeftSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { userId: 'somebody else' } },
  ],
});
