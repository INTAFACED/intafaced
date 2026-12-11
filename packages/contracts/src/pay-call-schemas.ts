import { z } from 'zod';
import { payPricingSnapshotViewSchema, payMerchantFailureSchema } from './pay-merchant-reads.js';
import { assetIdSchema as brandedAssetIdSchema } from './asset-id.js';
import { payAmountStringSchema, payMerchantIdSchema, payAssetCodeSchema, payReasonSchema } from './merchant-control.js';
import { PAY_TRAVEL_RULE_FIELDS, PAY_DEPOSIT_TRAVEL_RULE_STATES, PAY_DEPOSIT_WALLET_TYPES } from './pay-custody-deposit.js';

export const assetIdSchema = z.string().min(1).max(16);

export const amountSchema = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are unsigned decimal strings with at most 18 decimal places');

export const depositView = z.object({
  id: z.string().guid(),
  userId: z.string().guid(),
  assetId: assetIdSchema,
  amount: amountSchema,
  rail: z.string(),
  railRef: z.string(),
  status: z.enum(['pending', 'credited']),
  createdAt: z.string().datetime({ offset: true }),
});

export const paymentView = z.object({
  id: z.string().guid(),
  merchantId: z.string().guid(),
  profileId: z.string().guid().nullable(),
  amount: amountSchema,
  assetId: assetIdSchema,
  method: z.string(),
  railAdapter: z.string(),
  railRef: z.string().nullable(),
  status: z.enum(['created', 'authorized', 'captured', 'settled', 'refunded', 'disputed', 'failed']),
  capturedAmount: amountSchema,
  refundedAmount: amountSchema,
  createdAt: z.string().datetime({ offset: true }),
  customerRef: z.string().nullable(),
  pricingSnapshot: payPricingSnapshotViewSchema.nullable(),
  failure: payMerchantFailureSchema.nullable(),
});

export const limit = z.number().int().min(1).max(200);

export const id = z.string().guid();

export const listInputSchema = z.object({ limit: limit.optional(), after: id.optional() }).strict();

export const APPROVAL_STATUSES = ['pending', 'approved', 'executed', 'rejected', 'expired', 'canceled', 'failed'] as const;

export const requestViewSchema = z.object({
  id,
  userId: id,
  assetId: brandedAssetIdSchema,
  amount: z.string(),
  rail: z.string(),
  destination: z.object({ kind: z.string(), ref: z.string() }),
  networkId: z.string().nullable(),
  clientRef: z.string(),
  teamAccountId: id,
  requiredApprovals: z.number().int(),
  approvalCount: z.number().int(),
  approvedByMe: z.boolean(),
  holdAtSubmit: z.boolean(),
  status: z.enum(APPROVAL_STATUSES),
  failureCode: z.string().nullable(),
  expiresAt: z.string().datetime({ offset: true }),
  createdAt: z.string().datetime({ offset: true }),
  decidedAt: z.string().datetime({ offset: true }).nullable(),
});

export const getInputSchema = z.object({ requestId: id }).strict();

export const decideInputSchema = z.object({ requestId: id }).strict();

export const checkoutSessionView = z.object({
  id: z.string().guid(),
  status: z.enum(['open', 'completed', 'expired', 'cancelled']),
  label: z.string(),
  amount: amountSchema,
  currency: assetIdSchema,
  method: z.string(),
  expiresAt: z.string().datetime({ offset: true }),
  instruction: z.object({ reference: z.string(), amount: amountSchema, currency: assetIdSchema }).nullable(),
  heldForReview: z.boolean().optional(),
});

export const RAIL_CAPABILITIES = [
  'authorize',
  'capture',
  'refund',
  'payout',
  'webhook',
  'capture.partial',
  'void',
  'dispute',
  'mandate',
  'fx',
] as const;

export const RAIL_MODES = ['live', 'sandbox', 'absent'] as const;

export const subMerchantView = z.object({
  id: z.string().guid(),
  userId: z.string().nullable(),
  parentMerchantId: z.string().guid().nullable(),
  mode: z.enum(['gateway', 'psp', 'payfac']),
  status: z.enum(['pending', 'active', 'suspended', 'closed']).nullable(),
  kybStatus: z.enum(['none', 'pending', 'approved', 'rejected']).nullable(),
  settlingParty: z.string().nullable(),
  feeBps: z.number().int().nullable(),
  depth: z.number().int(),
  createdAt: z.string().datetime({ offset: true }),
});

export const PERMISSION_AREAS = [
  'merchant.profile',
  'checkout.profile',
  'payment.link',
  'payment',
  'payment.refund',
  'settlement',
  'settlement.payout',
  'webhook',
  'kyb',
  'submerchant',
  'permission',
] as const;

export const areaSchema = z.enum(PERMISSION_AREAS);

export const grantView = z.object({
  granteeMerchantId: z.string().guid(),
  subjectMerchantId: z.string().guid(),
  area: areaSchema,
  reason: z.string(),
  actorId: z.string(),
  actorMerchantId: z.string().guid(),
  grantedAt: z.string().datetime({ offset: true }),
});

export const permissionEventView = z.object({
  id: z.string().guid(),
  seq: z.string(),
  granteeMerchantId: z.string().guid(),
  subjectMerchantId: z.string().guid(),
  area: z.string(),
  action: z.enum(['grant', 'revoke']),
  reason: z.string(),
  actorId: z.string(),
  actorMerchantId: z.string().guid(),
  actorScope: z.string(),
  createdAt: z.string().datetime({ offset: true }),
});

export const fraudReviewRowSchema = z
  .object({
    id: z.string().min(1),
    merchantId: z.string().min(1),
    paymentId: z.string().nullable(),
    paymentRef: z.string().nullable(),
    amount: z.string(),
    assetId: brandedAssetIdSchema.min(1),
    status: z.enum(['open', 'claimed', 'allowed', 'declined']),
    reason: z.string(),
    createdAt: z.string().min(1),
    reasons: z.array(z.object({ ruleId: z.string(), detail: z.string() }).strict()),
    claimedBy: z.string().min(1).nullable(),
    claimedAt: z.string().min(1).nullable(),
  })
  .strict();

export const MAX_FEE_BPS = 9_999;

export const summaryPayment = z
  .object({
    id: z.string().guid(),
    status: z.string(),
    amount: payAmountStringSchema,
    assetId: brandedAssetIdSchema,
    createdAt: z.string().datetime({ offset: true }),
  })
  .strict();

export const subMerchantSummaryView = subMerchantView
  .extend({
    displayName: z.string().nullable(),
    legalName: z.string().nullable(),
    volume: z
      .object({
        window: z.object({ kind: z.literal('preset'), preset: z.literal('rolling_30d') }).strict(),
        items: z.array(
          z
            .object({
              assetCode: z.string(),
              volume: payAmountStringSchema,
              count: z.number().int().min(0),
            })
            .strict(),
        ),
      })
      .strict()
      .nullable(),
    recentPayments: z
      .object({
        items: z.array(summaryPayment),
        nextCursor: z.string().nullable(),
      })
      .strict()
      .nullable(),
    grants: z
      .object({
        items: z.array(
          z
            .object({
              area: z.string(),
              granteeMerchantId: z.string().guid(),
            })
            .strict(),
        ),
      })
      .strict()
      .nullable(),
  })
  .strict();

export const usageInputSchema = z.object({ merchantId: payMerchantIdSchema }).strict();

export const pricingPreviewInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    assetCode: payAssetCodeSchema,
    amount: payAmountStringSchema,
    monthlyVolume: payAmountStringSchema.optional(),
    conversion: z.boolean().optional(),
  })
  .strict();

export const approvalCancelInputSchema = z.object({ approvalId: z.string().guid(), reason: payReasonSchema }).strict();

export const approvalRequestInputSchema = z
  .object({
    merchantId: payMerchantIdSchema,
    settlementId: z.string().guid(),
    railId: z.string().min(1).max(64),
  })
  .strict();

export const onboardingDraftFieldsSchema = z
  .object({
    legalName: z.string().max(120).default(''),
    displayName: z.string().max(120).default(''),
    country: z.string().max(2).default(''),
    businessType: z.string().max(80).default(''),
    website: z.string().max(300).default(''),
    contactEmail: z.string().max(320).default(''),
    expectedVolume: z.string().max(200).default(''),
  })
  .strict();

export const onboardingDraftSchema = z.object({ fields: onboardingDraftFieldsSchema, updatedAt: z.string() }).nullable();

export const onboardingDraftSaveInputSchema = z
  .object({ fields: onboardingDraftFieldsSchema, seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) })
  .strict();

export const fieldSchema = z.enum(PAY_TRAVEL_RULE_FIELDS);

export const heldDepositViewSchema = z
  .object({
    depositId: z.string(),
    userId: z.string(),
    assetId: brandedAssetIdSchema,
    networkId: z.string(),
    txHash: z.string(),
    amount: z.string(),
    threshold: z.string(),
    ruleVersion: z.number().int(),
    requiredFields: z.array(fieldSchema),
    state: z.enum(PAY_DEPOSIT_TRAVEL_RULE_STATES),
    walletType: z.enum(PAY_DEPOSIT_WALLET_TYPES).nullable(),
    declaredAt: z.string().nullable(),
    waitDeadline: z.string().nullable(),
    openedAt: z.string(),
    lastActor: z.string(),
    lastReason: z.string().nullable(),
  })
  .strict();

export const founderApprovalDecideInputSchema = z
  .object({
    approvalId: z.string().guid(),
    decision: z.enum(['approve', 'reject']),
    expectedPayloadHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    reason: payReasonSchema,
  })
  .strict();

export const MERCHANT_NAME_MAX = 120;

// eslint-disable-next-line no-control-regex -- the point of this pattern is to match control characters
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060\u2066-\u2069\ufeff]/;

export function cleanMerchantName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || [...trimmed].length > MERCHANT_NAME_MAX || CONTROL_CHARACTER.test(trimmed)) return null;
  return trimmed;
}

export const merchantNameInputSchema = z
  .string()
  .transform((v) => v.trim())
  .refine((v) => cleanMerchantName(v) !== null, {
    message: `A name must be 1 to ${MERCHANT_NAME_MAX} characters with no control characters`,
  });
