import { z } from 'zod';
import { id } from './customer-pay-schemas.js';
import { amount, asset, timestamp } from './pay-merchant-ops-procedures.js';

export const paymentRefundRowSchema = z.object({
  id,
  refundId: z.string(),
  paymentId: id,
  amount,
  assetId: asset,
  status: z.enum(['posted', 'settled', 'reversed']),
  createdAt: timestamp,
  settledAt: timestamp.nullable().optional(),
});
export const activityItemSchema = z.object({
  id: z.string(),
  occurredAt: timestamp,
  actorId: z.string(),
  action: z.string(),
  objectType: z.string(),
  objectId: z.string(),
  detail: z.record(z.string(), z.string()),
});
export const ownTierSchema = z.union([
  z.object({ status: z.literal('not_configured') }),
  z.object({ status: z.literal('configured'), ownTierId: z.string(), tiers: z.array(z.object({ id: z.string(), name: z.string() })) }),
]);
export const customerSeriesSchema = z.object({
  customerRef: z.string(),
  bucket: z.string(),
  from: z.string(),
  to: z.string(),
  items: z.array(z.object({ period: z.string(), assetCode: asset, count: z.number().int(), volume: amount })),
  nextCursor: z.string().nullable(),
});
export const checkoutSettingsSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_configured') }),
  z.object({
    status: z.literal('configured'),
    profileId: z.string(),
    checkoutConfig: z.record(z.string(), z.unknown()),
    feeRouting: z.record(z.string(), z.unknown()).nullable(),
    domains: z.array(z.string()),
    createdAt: timestamp,
  }),
]);
