import { z } from 'zod';
import { signedAmountSchema, unsignedAmountSchema } from './wire-amount.js';
import { gridExitsSchema, venueGridSchema } from './trade-grid-procedures.js';

export const copyAckSchema = z.object({
  followId: z.string(),
  relationshipState: z.string(),
  newIntentFenced: z.boolean(),
  disposition: z.string(),
});

export const signalWebhookSchema = z.object({
  webhookId: z.string(),
  symbol: z.string(),
  venueOwner: z.string(),
  path: z.string(),
  tokenPrefix: z.string(),
  state: z.enum(['active', 'paused', 'ended']),
  createdAt: z.string(),
  token: z.string().nullable().optional(),
});

export const studioStrategySchema = z.object({
  id: z.string(),
  name: z.string(),
  language: z.string(),
  cash: unsignedAmountSchema,
  risk: z.object({ maxDrawdown: unsignedAmountSchema, maxNotional: unsignedAmountSchema, kill: unsignedAmountSchema }),
  environment: z.string(),
  claimLabel: z.string(),
  live: z.boolean(),
  simulated: z.boolean(),
});

const held = <T extends z.ZodTypeAny>(value: T) => z.object({ value: value.nullable(), reason: z.string().nullable() });
export const LEADER_MODES = ['spot', 'futures', 'bot', 'signal'] as const;

export const leaderRowSchema = z.object({
  leaderRef: z.string(),
  displayName: z.string(),
  marketMode: z.enum(LEADER_MODES),
  recordKind: z.string(),
  tenureStart: z.string().nullable(),
  assets: z.array(z.string()),
  publishedReturn: held(signedAmountSchema),
  maximumDrawdown: held(signedAmountSchema),
  copiersCount: z.number(),
  capacity: held(z.number()),
  leaderShareBps: held(z.string()),
});

export const leaderPageSchema = z.object({ leaders: z.array(leaderRowSchema), nextCursor: z.string().nullable() });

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

export const studioListSchema = z.object({ strategies: z.array(studioStrategySchema) });
