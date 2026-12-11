import { z } from 'zod';
import {
  payAmountStringSchema,
  payAssetCodeSchema,
  payMerchantIdSchema,
  payRequestIdSchema,
  payTimestampSchema,
} from './merchant-control.js';

export const payConversionModeSchema = z.literal('sandbox');

export const PAY_CONVERSION_STATUSES = [
  'quoted',
  'intent_committed',
  'placing',
  'placed',
  'partially_filled',
  'filled',
  'failed',
  'reversed',
  'expired',
] as const;
export const payConversionStatusSchema = z.enum(PAY_CONVERSION_STATUSES);
export type PayConversionStatus = (typeof PAY_CONVERSION_STATUSES)[number];

export const conversionQuoteInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    settlementId: z.string().guid(),
    fromAsset: payAssetCodeSchema,
    toAsset: payAssetCodeSchema,
    fromAmount: payAmountStringSchema,
  })
  .strict();
export type ConversionQuoteInput = z.infer<typeof conversionQuoteInputSchema>;

export const conversionQuoteSchema = z
  .object({
    quoteId: z.string().guid(),
    mode: payConversionModeSchema,
    merchantId: payMerchantIdSchema,
    settlementId: z.string().guid(),
    fromAsset: payAssetCodeSchema,
    toAsset: payAssetCodeSchema,
    fromAmount: payAmountStringSchema,
    rate: payAmountStringSchema,
    feeAmount: payAmountStringSchema,
    spreadAmount: payAmountStringSchema,
    minimumOutput: payAmountStringSchema,
    expectedOutput: payAmountStringSchema,
    expiresAt: payTimestampSchema,
  })
  .strict();
export type ConversionQuote = z.infer<typeof conversionQuoteSchema>;

export const conversionExecuteInputSchema = z
  .object({
    requestId: payRequestIdSchema,
    quoteId: z.string().guid(),
  })
  .strict();

export const conversionOrderSchema = z
  .object({
    conversionId: z.string().guid(),
    requestId: payRequestIdSchema,
    mode: payConversionModeSchema,
    merchantId: payMerchantIdSchema,
    settlementId: z.string().guid(),
    status: payConversionStatusSchema,
    fromAsset: payAssetCodeSchema,
    toAsset: payAssetCodeSchema,
    fromAmount: payAmountStringSchema,
    filledFromAmount: payAmountStringSchema,
    filledToAmount: payAmountStringSchema,
    failureCode: z.string().nullable(),
    createdAt: payTimestampSchema,
    updatedAt: payTimestampSchema,
  })
  .strict();
export type ConversionOrder = z.infer<typeof conversionOrderSchema>;

const conversionChangeHashSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);

export const conversionResolveProposeInputSchema = z
  .object({
    requestId: payRequestIdSchema,
    conversionId: z.string().guid(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const conversionResolveProposeResultSchema = z
  .object({
    requestId: payRequestIdSchema,
    status: z.enum(['pending', 'missing', 'not_placing', 'conflict']),
    changeHash: conversionChangeHashSchema.nullable(),
  })
  .strict();

export const conversionResolveConfirmInputSchema = z
  .object({
    requestId: payRequestIdSchema,
    decision: z.enum(['confirm', 'reject']),
    reason: z.string().trim().min(1).max(500),
    expectedChangeHash: conversionChangeHashSchema,
  })
  .strict();

export const conversionResolveConfirmResultSchema = z
  .object({
    requestId: payRequestIdSchema,
    status: z.enum(['confirmed', 'rejected', 'missing', 'hash_mismatch', 'same_founder', 'not_placing']),
    changeHash: conversionChangeHashSchema.nullable(),
    order: conversionOrderSchema.nullable(),
  })
  .strict();

export const conversionLateFillProposeInputSchema = z
  .object({
    requestId: payRequestIdSchema,
    auditId: z.string().guid(),
    settlement: z.string().trim().min(1).max(500),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const conversionLateFillProposeResultSchema = z
  .object({
    requestId: payRequestIdSchema,
    status: z.enum(['pending', 'missing', 'conflict', 'already_acked']),
    changeHash: conversionChangeHashSchema.nullable(),
  })
  .strict();

export const conversionLateFillConfirmResultSchema = z
  .object({
    requestId: payRequestIdSchema,
    status: z.enum(['confirmed', 'rejected', 'missing', 'hash_mismatch', 'same_founder', 'not_pending']),
    changeHash: conversionChangeHashSchema.nullable(),
    settlement: z.string().nullable(),
  })
  .strict();

export const conversionLateFillBookProposeInputSchema = z
  .object({
    requestId: payRequestIdSchema,
    auditId: z.string().guid(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const conversionLateFillBookProposeResultSchema = z
  .object({
    requestId: payRequestIdSchema,
    status: z.enum(['pending', 'missing', 'conflict', 'already_booked', 'absent', 'below_minimum', 'not_bookable']),
    changeHash: conversionChangeHashSchema.nullable(),
  })
  .strict();

export const conversionLateFillBookConfirmResultSchema = z
  .object({
    requestId: payRequestIdSchema,
    status: z.enum([
      'confirmed',
      'rejected',
      'missing',
      'hash_mismatch',
      'same_founder',
      'not_pending',
      'evidence_changed',
      'below_minimum',
      'already_booked',
    ]),
    changeHash: conversionChangeHashSchema.nullable(),
    funding: z.enum(['merchant', 'inventory']).nullable(),
    order: conversionOrderSchema.nullable(),
  })
  .strict();

export const conversionLateFillSweepResultSchema = z
  .object({
    checked: z.number().int().nonnegative(),
    found: z.number().int().nonnegative(),
    finalized: z.number().int().nonnegative(),
    busy: z.boolean(),
    errors: z
      .array(
        z
          .object({
            conversionId: z.string().guid(),
            code: z.string().min(1),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();

export const conversionHoldSweepResultSchema = z
  .object({
    released: z.number().int().nonnegative(),
    busy: z.boolean(),
    failures: z
      .array(
        z
          .object({
            conversionId: z.string().min(1),
            code: z.string().min(1),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();

export const conversionGetInputSchema = z.object({ conversionId: z.string().guid() }).strict();
export const conversionListInputSchema = z
  .object({ merchantId: payMerchantIdSchema, status: payConversionStatusSchema.optional(), limit: z.number().int().min(1).max(200) })
  .strict();
