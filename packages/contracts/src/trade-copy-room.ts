import { z } from 'zod';
import { signedAmountSchema, unsignedAmountSchema } from './wire-amount.js';
import { gridExitsSchema, venueGridSchema } from './trade-grid-procedures.js';

export const gridBotSchema = z.object({
  botId: z.string(),
  clientRequestId: z.string(),
  symbol: z.string(),
  baseAsset: z.string(),
  quoteAsset: z.string(),
  lowerPrice: unsignedAmountSchema,
  upperPrice: unsignedAmountSchema,
  gridCount: z.number(),
  investment: unsignedAmountSchema,
  reinitCount: z.number(),
  status: z.enum(['signing', 'initializing', 'running', 'paused_range', 'initialization_failed', 'stopped']),
  statusReason: z.string().nullable(),
  reserve: z.object({ key: z.string(), asset: z.string(), amount: unsignedAmountSchema, releasedAt: z.string().nullable() }).nullable(),
  levels: z.array(
    z.object({
      index: z.number(),
      price: unsignedAmountSchema,
      qty: unsignedAmountSchema,
      hold: unsignedAmountSchema,
      openOrder: z.object({ side: z.enum(['buy', 'sell']), orderId: z.string(), clientOrderId: z.string() }).nullable(),
    }),
  ),
  orders: z.array(
    z.object({
      clientOrderId: z.string(),
      orderId: z.string(),
      levelIndex: z.number(),
      side: z.enum(['buy', 'sell']),
      cycle: z.number(),
      price: unsignedAmountSchema,
      qty: unsignedAmountSchema,
      holdAmount: unsignedAmountSchema,
      status: z.enum(['open', 'filled', 'partial', 'cancelled']),
      pairProfit: signedAmountSchema.nullable(),
    }),
  ),
  exits: gridExitsSchema.optional(),
  gridProfit: signedAmountSchema,
  closedPairs: z.number(),
  withdrawableProfit: unsignedAmountSchema,
  gridApr: z.discriminatedUnion('state', [
    z.object({ state: z.literal('under_a_day'), percent: z.null() }),
    z.object({ state: z.literal('set'), percent: signedAmountSchema }),
  ]),
  createdAt: z.string(),
  venue: venueGridSchema.shape.venue.optional(),
  next: venueGridSchema.shape.next.optional(),
  fees: venueGridSchema.shape.fees.optional(),
});
