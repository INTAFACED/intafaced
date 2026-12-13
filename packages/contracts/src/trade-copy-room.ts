import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { signedAmountSchema, unsignedAmountSchema } from './wire-amount.js';
import { gridExitsSchema, venueGridSchema } from './trade-grid-procedures.js';

export const copyDeskSchema = z.object({
  feeSharePublished: z.boolean(),
  jurisdictionPublished: z.boolean(),
  leaderShareBps: z.string().nullable(),
  autoMirrorPlace: z.object({ published: z.boolean() }).optional(),
  minInvestment: z.string().nullable().optional(),
});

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

export const platformPausesSchema = z.object({
  leads: z.array(z.string()),
  botTypes: z.array(z.string()),
  symbols: z.array(z.string()),
});

export const algoPolicySchema = z.object({
  capability: z.object({ createEnabled: z.boolean(), jobsEnabled: z.boolean() }),
  immatureKinds: z.array(z.string()),
});

export const botListRowSchema = z.object({
  id: z.string(),
  kind: z.string(),
  market: z.string(),
  side: z.enum(['buy', 'sell']),
  totalQty: unsignedAmountSchema,
  filledQty: unsignedAmountSchema,
  status: z.enum(['active', 'paused', 'cancelled', 'completed', 'halted']),
  created: z.string(),
});

export const botListSchema = z.object({ rows: z.array(botListRowSchema), nextCursor: z.string().nullable() });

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

export const leaderProfileSchema = z.object({
  leader: leaderRowSchema,
  status: z.string(),
  definitionsVersion: z.string().nullable(),
  metrics: z.array(
    z.object({
      key: z.enum(['publishedReturn', 'maximumDrawdown', 'winRate', 'sharpeRatio']),
      value: z.string().nullable(),
      reason: z.string().nullable(),
      definition: z.string().nullable(),
    }),
  ),
});

export const leaderTradeSchema = z.object({
  tradeId: z.string(),
  symbol: z.string(),
  state: z.enum(['open', 'closed']),
  openedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  entryPrice: unsignedAmountSchema.nullable(),
  qty: unsignedAmountSchema,
  margin: unsignedAmountSchema.nullable(),
  takeProfit: unsignedAmountSchema.nullable(),
  stopLoss: unsignedAmountSchema.nullable(),
  closePrice: unsignedAmountSchema.nullable(),
  closedQty: unsignedAmountSchema,
  roiPercent: signedAmountSchema.nullable(),
});

export const leaderTradesSchema = z.object({ trades: z.array(leaderTradeSchema), nextCursor: z.string().nullable() });

export const copyPositionSchema = z.object({
  orderId: z.string(),
  market: z.string(),
  side: z.enum(['buy', 'sell']),
  qty: unsignedAmountSchema,
  filledQty: unsignedAmountSchema,
  price: unsignedAmountSchema,
  status: z.string(),
  placedAt: z.string(),
  venue: z
    .object({
      venueName: z.string(),
      test: z.boolean(),
      asOf: z.string(),
      placedBy: z.string(),
      fills: z.array(
        z.object({
          fillId: z.string(),
          amount: unsignedAmountSchema,
          price: unsignedAmountSchema,
          venueFee: unsignedAmountSchema,
          builderFee: unsignedAmountSchema,
          feeAsset: z.string(),
          filledAt: z.string(),
        }),
      ),
    })
    .optional(),
});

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

export const gridWithdrawalSchema = z.object({
  withdrawalId: z.string(),
  botId: z.string(),
  asset: z.string(),
  amount: unsignedAmountSchema,
  profitBefore: unsignedAmountSchema,
  profitAfter: unsignedAmountSchema,
  reserveBefore: unsignedAmountSchema,
  reserveAfter: unsignedAmountSchema,
  dailyCap: unsignedAmountSchema,
  capUsed: unsignedAmountSchema,
  capRemaining: unsignedAmountSchema,
  stepUpEventId: z.string(),
  appliedAt: z.string(),
});

export const gridTopUpSchema = z.object({
  topUpId: z.string(),
  botId: z.string(),
  asset: z.string(),
  amount: unsignedAmountSchema,
  investmentBefore: unsignedAmountSchema,
  investmentAfter: unsignedAmountSchema,
  freeBefore: unsignedAmountSchema,
  appliedAt: z.string(),
  bot: gridBotSchema,
});

export const gridSetupSchema = z.object({
  countRange: z.object({ min: z.number(), max: z.number() }).nullable(),
  boundsMaxDistanceBps: z.number().nullable(),
});

export const gridPresetsSchema = z.object({ source: z.null(), presets: z.array(z.never()) });

export const copiedPositionSchema = z.object({
  positionId: z.string(),
  market: z.string(),
  bought: unsignedAmountSchema,
  open: unsignedAmountSchema,
  closing: unsignedAmountSchema,
  status: z.enum(['buying', 'open', 'closing', 'closed']),
  placedAt: z.string(),
  reportedBy: z.object({ venue: z.string(), test: z.boolean(), asOf: z.string() }).optional(),
});

export const copiedMarketSchema = z.object({
  market: z.string(),
  fills: z.number().int().nullable(),
  filled: unsignedAmountSchema.nullable(),
  open: unsignedAmountSchema,
  averageEntry: unsignedAmountSchema.nullable(),
  funding: unsignedAmountSchema.nullable(),
});

export const leadEarningsSchema = z.object({
  profitShare: z.string(),
  leaderShareBps: z.string().nullable(),
  totals: z.array(z.object({ assetId: assetIdSchema, amount: unsignedAmountSchema })),
  items: z.array(
    z.object({
      fillId: z.string(),
      followId: z.string(),
      assetId: assetIdSchema,
      feeOnFill: unsignedAmountSchema,
      appliedShareBps: z.number().int(),
      amount: unsignedAmountSchema,
      at: z.string(),
      venueFillId: z.string().nullable(),
      ledgerKey: z.string(),
      owedBy: z.literal('intafaced'),
    }),
  ),
});

export const leadLevelSchema = z.object({
  leaderRef: z.string().nullable(),
  listingState: z.string().nullable(),
  level: z.string().nullable(),
  levelReason: z.string(),
  maxRatio: z.string().nullable(),
});

export const myLeadSchema = z
  .object({
    leaderRef: z.string(),
    applicationId: z.string(),
    displayName: z.string(),
    state: z.string(),
    instruments: z.array(z.string()),
  })
  .nullable();

export const leadMissionsSchema = z.object({
  missions: z.array(z.object({ id: z.enum(['apply', 'fund', 'listed']), done: z.boolean(), detail: z.string() })),
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});

export const leadTradeSchema = z.object({
  orderId: z.string(),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  price: unsignedAmountSchema.nullable(),
  amount: unsignedAmountSchema,
  filled: unsignedAmountSchema,
  status: z.string(),
  at: z.string(),
});

export const leadTradesSchema = z.object({
  ongoing: z.array(leadTradeSchema),
  history: z.array(leadTradeSchema),
  counts: z.object({ ongoing: z.number().int().nonnegative(), history: z.number().int().nonnegative() }),
});

export const leadCopiersSchema = z.array(
  z.object({ followRef: z.string(), status: z.enum(['Active', 'Paused', 'Stopping', 'Close only', 'Stopped']), since: z.string() }),
);

export const copyClosePositionSchema = z.object({
  positionId: z.string(),
  orderId: z.string(),
  qty: unsignedAmountSchema,
  duplicate: z.boolean(),
});

export const copySkipSchema = z.object({ leaderFillId: z.string(), reason: z.string(), at: z.string() });

export const followPositionsSchema = z.object({ positions: z.array(copyPositionSchema) });

export const copiedPositionsSchema = z.object({ positions: z.array(copiedPositionSchema), markets: z.array(copiedMarketSchema) });

export const copySkipLogSchema = z.object({ items: z.array(copySkipSchema) });

export const gridTopUpFreeSchema = z.object({ asset: z.string(), free: unsignedAmountSchema });

export const studioListSchema = z.object({ strategies: z.array(studioStrategySchema) });

export const venueFollowCheckSchemaOf = <F extends z.ZodTypeAny>(follow: F) =>
  z.union([
    z.object({ followId: z.string(), follow }),
    z.object({ followId: z.string(), follow: z.null(), quoteAsset: z.string(), maxAggregateExposure: unsignedAmountSchema }),
  ]);

export const leadApplicationSchema = z.object({
  applicationId: z.string(),
  state: z.enum(['submitted', 'under_review', 'approved', 'disapproved']),
  displayName: z.string(),
  submittedAt: z.string(),
  reason: z.string().nullable(),
  reapplyAfter: z.string().nullable().default(null),
});

const leadDecimal = z.string().regex(/^\d+(\.\d+)?$/);
export const leadEligibilitySchema = z.object({
  following: z.object({ leaderRef: z.string().nullable(), displayName: z.string() }).nullable(),
  threshold: leadDecimal.nullable(),
  venue: z.discriminatedUnion('state', [
    z.object({ state: z.enum(['off', 'none', 'unreadable']) }),
    z.object({ state: z.literal('read'), owner: z.string(), test: z.boolean(), usdc: leadDecimal, asOf: z.string() }),
  ]),
});
