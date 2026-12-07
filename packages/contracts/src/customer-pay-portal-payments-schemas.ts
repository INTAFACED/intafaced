/**
 * What the customer app's `features/pay/portal/payments/schemas.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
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
/** `merchantOps.activity.list` on main (#4826). Details are an allowlist of short labels and amounts. */
export const activityItemSchema = z.object({
  id: z.string(),
  occurredAt: timestamp,
  actorId: z.string(),
  action: z.string(),
  objectType: z.string(),
  objectId: z.string(),
  detail: z.record(z.string(), z.string()),
});
/** `merchantControl.tiers.list` on main: this merchant's own tier, or "not configured". Only the name is read here. */
export const ownTierSchema = z.union([
  z.object({ status: z.literal('not_configured') }),
  z.object({ status: z.literal('configured'), ownTierId: z.string(), tiers: z.array(z.object({ id: z.string(), name: z.string() })) }),
]);
/** `merchantOps.customers.series` on main (#4833): captured count and volume per day and asset. */
export const customerSeriesSchema = z.object({
  customerRef: z.string(),
  bucket: z.string(),
  from: z.string(),
  to: z.string(),
  items: z.array(z.object({ period: z.string(), assetCode: asset, count: z.number().int(), volume: amount })),
  nextCursor: z.string().nullable(),
});
/**
 * `merchant.checkoutSettings.get` on main (packages/contracts/src/pay-portal-reads.ts, #4871): the newest checkout
 * profile, or `not_configured`. `feeRouting` is null when this role may not see it. Nothing is filled in on the page.
 */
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
