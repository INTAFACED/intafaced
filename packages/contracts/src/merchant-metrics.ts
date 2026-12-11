import { z } from 'zod';
import { payAmountStringSchema, payAssetCodeSchema, payMerchantIdSchema, payTimestampSchema } from './merchant-control.js';

export const PAY_METRIC_PRESETS = ['today', 'rolling_7d', 'rolling_30d'] as const;
export const payMetricPresetSchema = z.enum(PAY_METRIC_PRESETS);

export const payMetricWindowSchema = z.union([
  z.object({ kind: z.literal('preset'), preset: payMetricPresetSchema }).strict(),
  z.object({ kind: z.literal('range'), from: payTimestampSchema, to: payTimestampSchema }).strict(),
]);
export type PayMetricWindow = z.infer<typeof payMetricWindowSchema>;

export const payAssetAmountSchema = z.object({ assetCode: payAssetCodeSchema, amount: payAmountStringSchema }).strict();
export type PayAssetAmount = z.infer<typeof payAssetAmountSchema>;

export const metricsFreshnessSchema = z
  .object({ asOf: payTimestampSchema.nullable(), lagSeconds: z.number().int().min(0).nullable() })
  .strict();
export type MetricsFreshness = z.infer<typeof metricsFreshnessSchema>;

export const PAY_PAYMENT_STATUSES = ['created', 'authorized', 'captured', 'settled', 'refunded', 'disputed', 'failed'] as const;
export const payPaymentStatusSchema = z.enum(PAY_PAYMENT_STATUSES);

export const merchantMetricsInputSchema = z.object({ merchantId: payMerchantIdSchema, window: payMetricWindowSchema }).strict();
export type MerchantMetricsInput = z.infer<typeof merchantMetricsInputSchema>;

export const merchantMetricsSnapshotSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    window: payMetricWindowSchema,
    freshness: metricsFreshnessSchema,
    balances: z.array(
      z.object({ assetCode: payAssetCodeSchema, clearing: payAmountStringSchema, available: payAmountStringSchema }).strict(),
    ),
    paymentCount: z.number().int().min(0),
    statusMix: z.array(z.object({ status: payPaymentStatusSchema, count: z.number().int().min(0) }).strict()),
    captured: z.array(payAssetAmountSchema),
    refunded: z.array(payAssetAmountSchema),
    net: z.array(payAssetAmountSchema),
    settlements: z.array(
      z
        .object({ assetCode: payAssetCodeSchema, gross: payAmountStringSchema, fees: payAmountStringSchema, net: payAmountStringSchema })
        .strict(),
    ),
    averagePayment: z.array(payAssetAmountSchema),
    largestPayment: z.array(payAssetAmountSchema),
    linkUsage: z.object({ linksUsed: z.number().int().min(0), paymentsViaLinks: z.number().int().min(0) }).strict(),
    feeRevenue: z.array(payAssetAmountSchema),
    conversionVolume: z.array(payAssetAmountSchema).nullable(),
  })
  .strict();
export type MerchantMetricsSnapshot = z.infer<typeof merchantMetricsSnapshotSchema>;

export const merchantMetricsSeriesInputSchema = z
  .object({ merchantId: payMerchantIdSchema, from: payTimestampSchema, to: payTimestampSchema, bucket: z.literal('day') })
  .strict();

export const merchantMetricsSeriesSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    freshness: metricsFreshnessSchema,
    points: z.array(
      z
        .object({
          day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          assetCode: payAssetCodeSchema,
          volume: payAmountStringSchema,
          feeRevenue: payAmountStringSchema,
        })
        .strict(),
    ),
  })
  .strict();
export type MerchantMetricsSeries = z.infer<typeof merchantMetricsSeriesSchema>;

export const merchantSettlementAssetsInputSchema = z.object({ merchantId: payMerchantIdSchema }).strict();
export type MerchantSettlementAssetsInput = z.infer<typeof merchantSettlementAssetsInputSchema>;

export const merchantSettlementAssetsSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    asOf: payTimestampSchema,
    assets: z
      .array(z.object({ assetCode: payAssetCodeSchema, clearing: payAmountStringSchema, available: payAmountStringSchema }).strict())
      .min(1),
  })
  .strict();
export type MerchantSettlementAssets = z.infer<typeof merchantSettlementAssetsSchema>;

export const merchantPartnerTermsInputSchema = z.object({ merchantId: payMerchantIdSchema }).strict();
export type MerchantPartnerTermsInput = z.infer<typeof merchantPartnerTermsInputSchema>;

const notKnownSchema = z.object({ known: z.literal(false) }).strict();

export const merchantPartnerTermsSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    partner: z.literal('TEST'),
    asOf: payTimestampSchema,
    reserveRule: z.union([
      notKnownSchema,
      z
        .object({ known: z.literal(true), rollingReserveBps: z.number().int().min(0).max(10_000), holdDays: z.number().int().min(0) })
        .strict(),
    ]),
    shortfallCover: z.union([notKnownSchema, z.object({ known: z.literal(true), who: z.enum(['merchant', 'partner', 'house']) }).strict()]),
    currencies: z.union([notKnownSchema, z.object({ known: z.literal(true), offered: z.array(payAssetCodeSchema) }).strict()]),
    instantPayout: z.union([
      notKnownSchema,
      z.object({ known: z.literal(true), offered: z.literal(false) }).strict(),
      z
        .object({
          known: z.literal(true),
          offered: z.literal(true),
          fee: z.union([
            notKnownSchema,
            z.object({ known: z.literal(true), amount: payAmountStringSchema, assetCode: payAssetCodeSchema }).strict(),
          ]),
        })
        .strict(),
    ]),
  })
  .strict();
export type MerchantPartnerTerms = z.infer<typeof merchantPartnerTermsSchema>;
