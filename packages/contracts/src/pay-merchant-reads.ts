import { z } from 'zod';
import { payAmountStringSchema, payAssetCodeSchema, payBpsSchema, payMerchantIdSchema, payTimestampSchema } from './merchant-control.js';

export const payListCursorSchema = z.string().min(1).max(300);
export const payListSearchSchema = z.string().trim().min(1).max(200);

const paymentStatusSchema = z.enum(['created', 'authorized', 'captured', 'settled', 'refunded', 'disputed', 'failed']);
const settlementStatusSchema = z.enum(['pending', 'posted', 'paid_out', 'failed']);

const pageLimitSchema = z.number().int().min(1).max(200).optional();

export const payPaymentListInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    status: paymentStatusSchema.optional(),
    limit: pageLimitSchema,
    cursor: payListCursorSchema.optional(),
    search: payListSearchSchema.optional(),
    assetId: payAssetCodeSchema.optional(),
    from: payTimestampSchema.optional(),
    to: payTimestampSchema.optional(),
    linkId: z.string().guid().optional(),
    amountMin: z.string().optional(),
    amountMax: z.string().optional(),
  })
  .strict();

export const payPaymentListSummarySchema = z
  .object({
    matchedCount: z.string().regex(/^(?:0|[1-9]\d*)$/),
    succeededCount: z.string().regex(/^(?:0|[1-9]\d*)$/),
    failedCount: z.string().regex(/^(?:0|[1-9]\d*)$/),
    finishedCount: z.string().regex(/^(?:0|[1-9]\d*)$/),
    successRate: z
      .string()
      .regex(/^(?:100|[1-9]?\d)$/)
      .nullable(),
  })
  .strict();

export const payPaymentAttemptSchema = z
  .object({
    id: z.string().guid(),
    at: payTimestampSchema,
    status: z.enum(['pending', 'authorized', 'failed']),
    railRef: z.string().nullable(),
    mapsTo: z.enum(['created', 'authorized', 'failed']),
  })
  .strict();

export const payPaymentConfirmationsSchema = z
  .object({ seen: z.number().int().min(0), required: z.number().int().min(1), asOf: payTimestampSchema })
  .strict();

export const paySettlementListInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    status: settlementStatusSchema.optional(),
    limit: pageLimitSchema,
    cursor: payListCursorSchema.optional(),
    search: payListSearchSchema.optional(),
    assetId: payAssetCodeSchema.optional(),
    from: payTimestampSchema.optional(),
    to: payTimestampSchema.optional(),
  })
  .strict();

export const paySettlementLinesInputSchema = z
  .object({
    settlementId: z.string().guid(),
    limit: pageLimitSchema,
    cursor: payListCursorSchema.optional(),
  })
  .strict();

export const payMerchantFailureSchema = z
  .object({
    code: z.string().regex(/^[a-z][a-z0-9._]{0,63}$/),
    message: z.string().min(1).max(200),
  })
  .strict();
export type PayMerchantFailure = z.infer<typeof payMerchantFailureSchema>;

export const payFeePartSchema = z
  .object({ kind: z.enum(['percent', 'flat', 'minimum', 'maximum']), amount: payAmountStringSchema })
  .strict();
export type PayFeePart = z.infer<typeof payFeePartSchema>;

export const payRecordedPricingSnapshotSchema = z
  .object({
    fee: payAmountStringSchema,
    assetCode: payAssetCodeSchema,
    appliedLayer: z.enum(['global', 'tier', 'merchant']),
    ruleId: z.string().guid(),
    feeBps: payBpsSchema,
    flatFee: payAmountStringSchema.nullable(),
    spreadBps: payBpsSchema.nullable(),
    roundingBeneficiary: z.enum(['platform', 'merchant']),
    roundingMode: z.enum(['ceil', 'floor']),
    bookedFee: payAmountStringSchema.nullable(),
    reserveAmount: payAmountStringSchema.nullable(),
    recordedAt: payTimestampSchema,
    parts: z.array(payFeePartSchema).min(1).max(4).nullable(),
  })
  .strict();
export type PayRecordedPricingSnapshot = z.infer<typeof payRecordedPricingSnapshotSchema>;

export const payFeeOnlySnapshotSchema = z.object({ fee: payAmountStringSchema }).strict();

export const payPricingSnapshotViewSchema = z.union([payRecordedPricingSnapshotSchema, payFeeOnlySnapshotSchema]);

export const paySettlementLineSchema = z
  .object({
    paymentId: z.string().guid(),
    amount: payAmountStringSchema.nullable(),
    assetId: payAssetCodeSchema,
    createdAt: payTimestampSchema,
    includedAmountKnown: z.boolean(),
  })
  .strict();
export type PaySettlementLine = z.infer<typeof paySettlementLineSchema>;

export const payHeldClearingSchema = z.object({
  paymentId: z.string().guid(),
  amount: payAmountStringSchema,
  assetId: payAssetCodeSchema,
  availableOn: payTimestampSchema.nullable(),
  settlementId: z.string().guid().optional(),
});
export type PayHeldClearing = z.infer<typeof payHeldClearingSchema>;

export const paySettlementClearingSchema = z.object({ held: z.array(payHeldClearingSchema) });

export const paySettlementViewSchema = z.object({
  id: z.string().guid(),
  merchantId: z.string().guid(),
  window: z.string(),
  assetId: payAssetCodeSchema,
  gross: payAmountStringSchema,
  fees: payAmountStringSchema,
  net: payAmountStringSchema,
  payoutMethod: z.string().nullable(),
  payoutRef: z.string().nullable(),
  status: z.enum(['pending', 'posted', 'paid_out', 'failed']),
  clearingPending: z.array(payHeldClearingSchema).optional(),
});
export type PaySettlementView = z.infer<typeof paySettlementViewSchema>;

export const paySettlementDetailViewSchema = paySettlementViewSchema.extend({
  createdAt: payTimestampSchema.nullable(),
  sentAt: payTimestampSchema.nullable(),
  settledAt: payTimestampSchema.nullable(),
  failedAt: payTimestampSchema.nullable(),
  failure: payMerchantFailureSchema.nullable(),
  pricingSnapshot: payPricingSnapshotViewSchema.nullable(),
});
export type PaySettlementDetailView = z.infer<typeof paySettlementDetailViewSchema>;

export function payPageSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() }).strict();
}
export * from './pay-payment-views.js';
