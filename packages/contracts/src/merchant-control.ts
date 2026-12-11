import { z } from 'zod';
import { jsonValueSchema } from './procedure-strict-schema.js';

export const payAmountStringSchema = z
  .string()
  .regex(/^\d+(\.\d{1,18})?$/, 'amounts are unsigned decimal strings with at most 18 decimal places');
export type PayAmountString = z.infer<typeof payAmountStringSchema>;

export const payAssetCodeSchema = z.string().min(1).max(16);

export const payMerchantIdSchema = z.string().guid();
export const payRequestIdSchema = z.string().guid();
export const payTimestampSchema = z.string().datetime({ offset: true });
export const payVersionSchema = z
  .string()
  .max(40)
  .regex(/^(?:0|[1-9]\d*)$/);
export const payReasonSchema = z.string().trim().min(3).max(500);
export const payBpsSchema = z.number().int().min(0).max(10_000);

export const payRiskTierIdSchema = z.string().regex(/^[a-z][a-z0-9_-]{1,31}$/, 'tier ids are lowercase slugs');
export type PayRiskTierId = z.infer<typeof payRiskTierIdSchema>;
export const payMerchantArchetypeIdSchema = z.string().regex(/^[a-z][a-z0-9_-]{1,31}$/, 'archetype ids are lowercase slugs');

export const PAY_CAP_KINDS = ['per_payment', 'daily_intake', 'monthly_intake', 'daily_payout', 'beneficiaries_per_day'] as const;
export type PayCapKind = (typeof PAY_CAP_KINDS)[number];
export const payCapKindSchema = z.enum(PAY_CAP_KINDS);

export const payMoneyCapSchema = z
  .object({
    kind: z.enum(['per_payment', 'daily_intake', 'monthly_intake', 'daily_payout']),
    assetCode: payAssetCodeSchema,
    limit: payAmountStringSchema,
  })
  .strict();
export const payCountCapSchema = z
  .object({ kind: z.literal('beneficiaries_per_day'), limit: z.number().int().min(0).max(1_000_000) })
  .strict();
export const payCapSchema = z.union([payMoneyCapSchema, payCountCapSchema]);
export type PayCap = z.infer<typeof payCapSchema>;

export const payRoundingBeneficiarySchema = z.enum(['platform', 'merchant']);

export const payPricingBandSchema = z
  .object({
    fromAmount: payAmountStringSchema,
    feeBps: payBpsSchema,
    flatFee: payAmountStringSchema.nullable(),
  })
  .strict();
export const PAY_PRICING_LAYERS = ['global', 'tier', 'merchant'] as const;
export const payPricingLayerSchema = z.enum(PAY_PRICING_LAYERS);

export const payPricingRuleSchema = z
  .object({
    layer: payPricingLayerSchema,
    scopeId: z.string().min(1).max(64).nullable(),
    assetCode: payAssetCodeSchema,
    bands: z.array(payPricingBandSchema).min(1).max(64),
    spreadBps: payBpsSchema.nullable(),
    roundingBeneficiary: payRoundingBeneficiarySchema,
  })
  .strict();
export type PayPricingRule = z.infer<typeof payPricingRuleSchema>;

export const payPricingSnapshotSchema = z
  .object({
    snapshotId: z.string().guid(),
    appliedLayer: payPricingLayerSchema,
    rule: payPricingRuleSchema,
    feeBps: payBpsSchema,
    flatFee: payAmountStringSchema.nullable(),
    spreadBps: payBpsSchema.nullable(),
    roundingBeneficiary: payRoundingBeneficiarySchema,
    capturedAt: payTimestampSchema,
  })
  .strict();
export type PayPricingSnapshot = z.infer<typeof payPricingSnapshotSchema>;

export const payReserveSchema = z
  .object({
    rollingReserveBps: payBpsSchema.nullable(),
    holdDays: z.number().int().min(0).max(365).nullable(),
  })
  .strict();

export const PAY_RESERVE_NOT_ENFORCED = 'not enforced: reserve ledger unwired' as const;

export const payReserveViewSchema = payReserveSchema
  .extend({
    enforcement: z.literal(PAY_RESERVE_NOT_ENFORCED).optional(),
  })
  .strict();

export const merchantControlProfileSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    tierId: payRiskTierIdSchema.nullable(),
    archetypeId: payMerchantArchetypeIdSchema.nullable(),
    caps: z.array(payCapSchema).max(32).nullable(),
    pricing: z.array(payPricingRuleSchema).max(32).nullable(),
    reserve: payReserveViewSchema.nullable(),
    version: payVersionSchema,
    updatedAt: payTimestampSchema.nullable(),
  })
  .strict();
export type MerchantControlProfile = z.infer<typeof merchantControlProfileSchema>;

export const merchantControlGetInputSchema = z.object({ merchantId: payMerchantIdSchema }).strict();

export const merchantControlChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('set_tier'), tierId: payRiskTierIdSchema, archetypeId: payMerchantArchetypeIdSchema.nullable() }).strict(),
  z.object({ kind: z.literal('set_caps'), caps: z.array(payCapSchema).min(1).max(32) }).strict(),
  z.object({ kind: z.literal('set_pricing'), pricing: z.array(payPricingRuleSchema).min(1).max(32) }).strict(),
  z.object({ kind: z.literal('set_reserve'), reserve: payReserveSchema }).strict(),
]);
export type MerchantControlChange = z.infer<typeof merchantControlChangeSchema>;

export const merchantControlChangeInputSchema = z
  .object({
    requestId: payRequestIdSchema,
    merchantId: payMerchantIdSchema,
    change: merchantControlChangeSchema,
    reason: payReasonSchema,
    expectedVersion: payVersionSchema,
  })
  .strict();
export type MerchantControlChangeInput = z.infer<typeof merchantControlChangeInputSchema>;

export const merchantControlChangeResultSchema = z
  .object({
    requestId: payRequestIdSchema,
    merchantId: payMerchantIdSchema,
    outcome: z.enum(['changed', 'noop', 'refused', 'conflict', 'pending_second_approval']),
    actorUserId: z.string().guid(),
    profile: merchantControlProfileSchema.nullable(),
    occurredAt: payTimestampSchema,
  })
  .strict();
export type MerchantControlChangeResult = z.infer<typeof merchantControlChangeResultSchema>;

export const PAY_PAYOUT_APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'voided', 'expired', 'consumed'] as const;
export const payPayoutApprovalStatusSchema = z.enum(PAY_PAYOUT_APPROVAL_STATUSES);

export const payMaskedDestinationSchema = z.string().min(1).max(16);
export const payRailIdSchema = z.string().min(1).max(64);
export const payDestinationKindSchema = z.string().min(1).max(32);

export const payoutApprovalSchema = z
  .object({
    approvalId: z.string().guid(),
    merchantId: payMerchantIdSchema,
    settlementId: z.string().guid(),
    amount: payAmountStringSchema,
    assetCode: payAssetCodeSchema,
    payloadHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    status: payPayoutApprovalStatusSchema,
    makerUserId: z.string().guid(),
    checkerUserId: z.string().guid().nullable(),
    createdAt: payTimestampSchema,
    decidedAt: payTimestampSchema.nullable(),
    expiresAt: payTimestampSchema,
    railId: payRailIdSchema,
    destinationKind: payDestinationKindSchema,
    destinationMasked: payMaskedDestinationSchema,
  })
  .strict();
export type PayoutApproval = z.infer<typeof payoutApprovalSchema>;

export const merchantControlApprovalListInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    status: payPayoutApprovalStatusSchema.optional(),
    limit: z.number().int().min(1).max(200),
    cursor: z.string().min(1).max(300).optional(),
    search: z.string().trim().min(1).max(200).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export const dailyPayoutRemainingSchema = z
  .object({
    assetCode: payAssetCodeSchema,
    remaining: payAmountStringSchema.nullable(),
  })
  .strict();

export const merchantControlApprovalPageSchema = z
  .object({
    items: z.array(payoutApprovalSchema),
    nextCursor: z.string().nullable(),
    dailyPayoutRemaining: z.array(dailyPayoutRemainingSchema).max(232),
  })
  .strict();

export const merchantControlApprovalDecideInputSchema = z
  .object({
    approvalId: z.string().guid(),
    decision: z.enum(['approve', 'reject']),
    expectedPayloadHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    reason: payReasonSchema,
  })
  .strict();

export const payPayoutFeeSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('not_charged') }).strict()]);
export type PayPayoutFee = z.infer<typeof payPayoutFeeSchema>;

export const merchantTierFeeSchema = z
  .object({
    assetCode: payAssetCodeSchema,
    bands: z.array(payPricingBandSchema).min(1).max(64),
    spreadBps: payBpsSchema.nullable().optional(),
    roundingBeneficiary: payRoundingBeneficiarySchema,
    minFee: payAmountStringSchema.nullable(),
    maxFee: payAmountStringSchema.nullable(),
    version: payVersionSchema,
  })
  .strict();
export type MerchantTierFee = z.infer<typeof merchantTierFeeSchema>;

export const merchantTierSummarySchema = z
  .object({
    id: payRiskTierIdSchema,
    name: z.string().min(1).max(64),
    archetype: z.enum(['psp', 'broker', 'gaming', 'standard']),
    caps: z.array(payCapSchema).min(1).max(32),
    reserve: payReserveSchema.nullable(),
    fees: z.array(merchantTierFeeSchema).max(32),
    payoutFee: payPayoutFeeSchema.nullable(),
    version: payVersionSchema,
  })
  .strict();
export type MerchantTierSummary = z.infer<typeof merchantTierSummarySchema>;

export const merchantTierListInputSchema = z.object({ merchantId: payMerchantIdSchema }).strict();
const merchantTierConfiguredSchema = z
  .object({
    status: z.literal('configured'),
    ownTierId: payRiskTierIdSchema.nullable(),
    tiers: z.array(merchantTierSummarySchema).min(1).max(64),
  })
  .strict();
export const merchantTierListSchema = z
  .discriminatedUnion('status', [
    z.object({ status: z.literal('not_configured'), ownTierId: z.null() }).strict(),
    merchantTierConfiguredSchema,
  ])
  .superRefine((value, ctx) => {
    if (value.status !== 'configured') return;
    const ids = value.tiers.map((tier) => tier.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'tier ids must be unique' });
    }
    if (value.ownTierId !== null && !ids.includes(value.ownTierId)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'current tier must be one of the listed tiers' });
    }
  });
export type MerchantTierList = z.infer<typeof merchantTierListSchema>;

export const merchantPricingHistoryEventSchema = z
  .object({
    ruleId: z.string().guid(),
    layer: payPricingLayerSchema,
    scopeId: z.string().min(1).max(64).nullable(),
    assetCode: payAssetCodeSchema,
    bands: z.array(payPricingBandSchema).min(1).max(64),
    spreadBps: payBpsSchema.nullable(),
    roundingBeneficiary: payRoundingBeneficiarySchema,
    minFee: payAmountStringSchema.nullable(),
    maxFee: payAmountStringSchema.nullable(),
    version: payVersionSchema,
    createdAt: payTimestampSchema,
    supersededAt: payTimestampSchema.nullable(),
  })
  .strict();
export type MerchantPricingHistoryEvent = z.infer<typeof merchantPricingHistoryEventSchema>;

export const merchantPricingHistoryInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    limit: z.number().int().min(1).max(200),
  })
  .strict();
export const merchantPricingHistorySchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not_configured'), events: z.tuple([]) }).strict(),
  z.object({ status: z.literal('configured'), events: z.array(merchantPricingHistoryEventSchema).min(1).max(200) }).strict(),
]);
export type MerchantPricingHistory = z.infer<typeof merchantPricingHistorySchema>;

export const merchantLimitCapsSchema = z.union([
  z.array(payCapSchema).min(1).max(32),
  z.object({ raw: jsonValueSchema, capsReadable: z.literal(false) }).strict(),
]);
export type MerchantLimitCaps = z.infer<typeof merchantLimitCapsSchema>;

export const merchantLimitRequestSchema = z
  .object({
    requestId: payRequestIdSchema,
    merchantId: payMerchantIdSchema,
    caps: merchantLimitCapsSchema,
    reason: payReasonSchema,
    status: z.literal('pending'),
    requestedBy: z.string().min(1).max(128),
    createdAt: payTimestampSchema,
  })
  .strict();
export type MerchantLimitRequest = z.infer<typeof merchantLimitRequestSchema>;

const merchantLimitAskAmountSchema = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,29})(?:\.\d{1,18})?$/)
  .refine((value) => !/^0+(?:\.0+)?$/.test(value), 'limit must be greater than zero');

const merchantLimitAskCapSchema = z.union([
  payMoneyCapSchema.extend({ limit: merchantLimitAskAmountSchema }).strict(),
  z.object({ kind: z.literal('beneficiaries_per_day'), limit: z.number().int().min(1).max(1_000_000) }).strict(),
]);

export const merchantLimitAskCapsSchema = z
  .array(merchantLimitAskCapSchema)
  .min(1)
  .max(32)
  .superRefine((caps, ctx) => {
    const seen = new Set<string>();
    for (const cap of caps) {
      const key = cap.kind === 'beneficiaries_per_day' ? cap.kind : `${cap.kind}:${cap.assetCode}`;
      if (seen.has(key)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'duplicate cap kind and asset' });
        return;
      }
      seen.add(key);
    }
  });

export const merchantLimitIncreaseInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    requestId: payRequestIdSchema,
    caps: merchantLimitAskCapsSchema,
    reason: payReasonSchema,
  })
  .strict();
export const merchantLimitIncreaseResultSchema = merchantLimitRequestSchema
  .extend({ outcome: z.enum(['stored', 'already_open']) })
  .strict();
export type MerchantLimitIncreaseResult = z.infer<typeof merchantLimitIncreaseResultSchema>;

export const merchantLimitTerminalSchema = z
  .object({
    requestId: payRequestIdSchema,
    merchantId: payMerchantIdSchema,
    caps: merchantLimitCapsSchema,
    reason: payReasonSchema,
    requestedBy: z.string().min(1).max(128),
    createdAt: payTimestampSchema,
    status: z.enum(['withdrawn', 'closed']),
    closedAt: payTimestampSchema,
    closedBy: z.string().min(1).max(128),
    closeReason: payReasonSchema,
  })
  .strict();
export type MerchantLimitTerminal = z.infer<typeof merchantLimitTerminalSchema>;

export const merchantLimitWithdrawInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    requestId: payRequestIdSchema,
    reason: payReasonSchema,
  })
  .strict();
export const merchantLimitWithdrawResultSchema = merchantLimitTerminalSchema.extend({ status: z.literal('withdrawn') }).strict();
export type MerchantLimitWithdrawResult = z.infer<typeof merchantLimitWithdrawResultSchema>;

export const founderLimitRequestCloseInputSchema = z
  .object({
    requestId: payRequestIdSchema,
    reason: payReasonSchema,
  })
  .strict();
export const founderLimitRequestCloseResultSchema = merchantLimitTerminalSchema
  .omit({ caps: true })
  .extend({
    status: z.literal('closed'),
    caps: z.union([z.array(payCapSchema).min(1).max(32), z.unknown()]),
  })
  .strict();
export type FounderLimitRequestCloseResult = z.infer<typeof founderLimitRequestCloseResultSchema>;

export const merchantLimitOpenInputSchema = z.object({ merchantId: payMerchantIdSchema }).strict();
export const merchantLimitOpenSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('none') }).strict(),
  z.object({ status: z.literal('pending'), request: merchantLimitRequestSchema }).strict(),
]);
export type MerchantLimitOpen = z.infer<typeof merchantLimitOpenSchema>;

export const founderLimitRequestListInputSchema = z
  .object({
    limit: z.number().int().min(1).max(200),
    cursor: z
      .string()
      .regex(/^[1-9]\d*$/)
      .optional(),
  })
  .strict();
export const founderLimitRequestListSchema = z
  .object({
    requests: z.array(merchantLimitRequestSchema).max(200),
    nextCursor: z.string().nullable(),
  })
  .strict();
export type FounderLimitRequestList = z.infer<typeof founderLimitRequestListSchema>;

export const RESERVE_HOLDING = 'recorded_not_withheld' as const;

export const merchantReserveViewSchema = z
  .object({
    merchantId: z.string().guid(),
    rule: z
      .object({ rollingReserveBps: z.number().int().min(0), holdDays: z.number().int().min(0) })
      .strict()
      .nullable(),
    holding: z.literal(RESERVE_HOLDING),
    payoutsRefused: z.boolean(),
    assets: z.array(
      z
        .object({
          assetCode: payAssetCodeSchema,
          recordedAmount: payAmountStringSchema,
          entries: z.number().int().nonnegative(),
          nextReleaseAt: payTimestampSchema.nullable(),
          lastReleaseAt: payTimestampSchema.nullable(),
        })
        .strict(),
    ),
    readAt: payTimestampSchema,
  })
  .strict();
export type MerchantReserveView = z.infer<typeof merchantReserveViewSchema>;

export const payPricingQuoteSchema = z
  .object({
    ruleId: z.string().guid(),
    appliedLayer: z.enum(['global', 'tier', 'merchant']),
    ruleChain: z.array(
      z.object({ layer: z.enum(['global', 'tier', 'merchant']), ruleId: z.string().guid(), version: payVersionSchema }).strict(),
    ),
    monthlyVolumeBefore: payAmountStringSchema,
    bandFrom: payAmountStringSchema,
    feeBps: payBpsSchema,
    flatFee: payAmountStringSchema.nullable(),
    spreadBps: payBpsSchema.nullable(),
    roundingBeneficiary: z.enum(['platform', 'merchant']),
    roundingMode: z.enum(['ceil', 'floor']),
    bpsFee: payAmountStringSchema,
    feeBeforeClamp: payAmountStringSchema,
    fee: payAmountStringSchema,
    spread: payAmountStringSchema.nullable(),
    net: z.string().regex(/^-?\d+(\.\d{1,18})?$/),
  })
  .strict();
export type PayPricingQuote = z.infer<typeof payPricingQuoteSchema>;

export const payControlUsageSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    tierId: payRiskTierIdSchema.nullable(),
    asOf: payTimestampSchema,
    rows: z.array(
      z
        .object({
          kind: z.enum(['per_payment', 'daily_intake', 'monthly_intake', 'daily_payout', 'beneficiaries_per_day']),
          assetCode: payAssetCodeSchema.nullable(),
          limit: payAmountStringSchema,
          used: payAmountStringSchema.nullable(),
          remaining: payAmountStringSchema.nullable(),
          resetsAt: payTimestampSchema.nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type PayControlUsage = z.infer<typeof payControlUsageSchema>;
