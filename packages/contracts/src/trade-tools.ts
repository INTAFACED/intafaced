import { z } from 'zod';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';

export const side = z.enum(['buy', 'sell']);
export const source = z.object({ kind: z.literal('book'), symbol: z.string(), asOf: z.string() });
export const copyFollowSchema = z.object({
  followId: z.string(),
  leaderId: z.string().nullable(),
  leaderRef: z.string().nullable().optional(),
  permittedMarkets: z.array(z.string()),
  maxNotionalPerOrder: decimalSchema,
  maxAggregateExposure: decimalSchema,
  fixedOrderSize: decimalSchema.nullable().optional(),
  sizingMode: z.enum(['fixed_amount', 'smart_sync']).optional(),
  maxPerMarket: decimalSchema.nullable().optional(),
  maxPerDay: decimalSchema.nullable().optional(),
  reserve: z.object({ asset: z.string(), amount: decimalSchema, released: z.boolean() }).nullable().optional(),
  maxLoss: decimalSchema.nullable(),
  currentExposure: decimalSchema,
  remainingExposure: decimalSchema,
  expiresAt: z.string(),
  region: z.string(),
  feeShareKilled: z.boolean(),
  sessionKeyGranted: z.boolean(),
  sessionKeyRevoked: z.boolean(),
  relationshipState: z.string(),
  newIntentFenced: z.boolean(),
  createdAt: z.string().optional(),
});
export const otcQuoteSchema = z.object({
  quoteId: z.string(),
  side,
  baseAsset: z.string(),
  quoteAsset: z.string(),
  qty: decimalSchema,
  midPrice: decimalSchema,
  quotedPrice: decimalSchema,
  midNotional: decimalSchema,
  userNotional: decimalSchema,
  spreadBps: z.number().int(),
  spreadNotional: decimalSchema,
  counterparty: z.string(),
  counterpartyId: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  status: z.string(),
  lifecycle: z.string().optional(),
  acceptedAt: z.string().nullable().optional(),
  fillPrice: decimalSchema.nullable().optional(),
  settleBy: z.string().nullable().optional(),
  settleWindowMs: z.number().int().nullable().optional(),
});
export const otcFillSchema = z.object({
  quoteId: z.string(),
  side,
  baseAsset: z.string(),
  quoteAsset: z.string(),
  qty: decimalSchema,
  fillPrice: decimalSchema,
  fillNotional: decimalSchema,
  spreadBps: z.number().int(),
  counterparty: z.string(),
  counterpartyId: z.string(),
  acceptedAt: z.string(),
});
export const positionPreviewSchema = z.object({
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  size: decimalSchema,
  leverage: decimalSchema,
  marginMode: z.literal('isolated'),
  markPrice: decimalSchema.nullable(),
  markSource: z.unknown().nullable(),
  leverageCap: decimalSchema.nullable(),
  orderValue: decimalSchema.nullable(),
  initialMargin: decimalSchema.nullable(),
  estimatedFee: decimalSchema.nullable(),
  liquidationPrice: decimalSchema.nullable(),
  type: z.enum(['market', 'limit']).optional(),
  band: z
    .object({
      fraction: decimalSchema,
      low: decimalSchema,
      high: decimalSchema,
      staticFraction: decimalSchema.optional(),
      source: z.enum(['static', 'dynamic']).optional(),
      reason: z.string().optional(),
      max: decimalSchema.nullable().optional(),
      premium: decimalSchema.nullable().optional(),
      changedAt: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  slippageCapBps: z.number().int().nullable().optional(),
  orderPrice: decimalSchema.nullable().optional(),
  priceCorrection: z.object({ asked: decimalSchema, applied: decimalSchema }).nullable().optional(),
  maxOrderNotional: decimalSchema.nullable().optional(),
  split: z
    .object({ parts: z.number().int(), sizes: z.array(decimalSchema) })
    .nullable()
    .optional(),
  riskTier: z
    .object({
      current: z.number().int().nullable(),
      projected: z.number().int(),
      maintenanceBps: z.number().int(),
      maintenanceRate: decimalSchema,
      notional: decimalSchema,
      confirmRequired: z.boolean(),
    })
    .nullable()
    .optional(),
  openInterest: z
    .object({
      limit: decimalSchema,
      shareBps: z.number().int(),
      accountCap: decimalSchema,
      accountCommitted: decimalSchema,
      marketCommitted: decimalSchema,
      room: decimalSchema,
      binding: z.enum(['account', 'market']),
    })
    .nullable()
    .optional(),
  orderable: z.boolean(),
  refusals: z.array(z.object({ code: z.string(), field: z.string(), message: z.string(), venue: z.string().optional() })),
});
export const convertPairsSchema = z.object({
  assets: z.array(z.object({ asset: z.string(), maxPerConvert: z.object({ amount: decimalSchema, asset: z.string() }).nullable() })),
  restricted: z.array(z.string()),
  paused: z.boolean().default(false),
});
export type ConvertPairs = z.infer<typeof convertPairsSchema>;

export const copyActionSchema = z.object({
  followId: z.string(),
  relationshipState: z.string(),
  newIntentFenced: z.boolean(),
  disposition: z.string(),
});
export const adlDisclosureSchema = z.object({ version: z.string(), copy: z.string(), acknowledged: z.boolean() });
