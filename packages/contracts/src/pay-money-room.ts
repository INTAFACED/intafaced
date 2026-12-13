import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

const id = z.string().guid();
const stamp = z.string().datetime({ offset: true });
const amount = z.string().regex(/^0*\d{1,20}(\.\d{1,18})?$/);
const destination = z.object({ kind: z.string(), ref: z.string() });

export const PAY_WITHDRAWAL_SHOWN = [
  'requested',
  'pending_review',
  'approved',
  'held',
  'dispatching',
  'broadcast',
  'confirming',
  'settled',
  'rejected',
  'canceled',
  'failed',
  'needs_review',
] as const;

export const PAY_WITHDRAWAL_RETURN_REASONS = ['destination_rejected', 'network_returned', 'other'] as const;

export const payWithdrawalSchema = z.object({
  id,
  userId: id,
  assetId: assetIdSchema.min(1).max(16),
  amount,
  rail: z.string(),
  destination,
  clientRef: z.string(),
  railRef: z.string().nullable(),
  attempts: z.number().int(),
  failureCode: z.string().nullable(),
  status: z.enum(['pending', 'held', 'sent', 'failed']),
  createdAt: stamp,
  customerStatus: z.enum(PAY_WITHDRAWAL_SHOWN).optional(),
  cancellable: z.boolean().optional(),
  networkId: z.string().nullable().optional(),
  fee: amount.nullable().optional(),
});

export const payCanceledWithdrawalSchema = payWithdrawalSchema.extend({
  customerStatus: z.literal('canceled'),
  holdReleased: z.boolean().nullable(),
});

export const payWithdrawalHistoryItemSchema = z.object({
  id,
  userId: id,
  assetId: assetIdSchema.min(1).max(16),
  amount,
  rail: z.string(),
  destination,
  clientRef: z.string(),
  railRef: z.string().nullable(),
  attempts: z.number().int(),
  status: z.enum(PAY_WITHDRAWAL_SHOWN),
  failure: z.object({ code: z.string(), known: z.boolean(), message: z.string() }).nullable(),
  returned: z.boolean(),
  returnedFunds: z
    .object({ amount, reasonCode: z.enum(PAY_WITHDRAWAL_RETURN_REASONS).nullable(), credited: z.boolean() })
    .nullable()
    .optional(),
  createdAt: stamp,
});

export const payWithdrawalHistoryPageSchema = z.object({
  items: z.array(payWithdrawalHistoryItemSchema),
  next: z.string().min(1).max(200).nullable(),
});

export const payWithdrawQuoteSchema = z.object({
  quoteRef: z.string(),
  assetId: assetIdSchema,
  networkId: z.string(),
  amount,
  feeMode: z.enum(['on_top', 'deducted']),
  fees: z.array(z.object({ kind: z.enum(['network']), amount })),
  feeTotal: amount,
  netAmount: amount,
  totalDebit: amount,
  feeSource: z.string(),
  quotedAt: stamp,
  expiresAt: stamp,
  expired: z.boolean(),
  acceptedBy: z.string().nullable(),
});

export const payWithdrawNetworkRulesSchema = z
  .object({
    assetId: assetIdSchema,
    networkId: z.string(),
    minimum: amount,
    maximum: amount,
    step: amount,
    tag: z.enum(['none', 'required']),
  })
  .strict();

export const payWithdrawDestinationSchema = z.union([
  z.object({ kind: z.enum(['internal', 'self', 'external']) }),
  z.object({ kind: z.literal('unavailable'), reason: z.enum(['expired', 'unavailable']) }),
]);

export const PAY_APPROVAL_STATUSES = ['pending', 'approved', 'executed', 'rejected', 'expired', 'canceled', 'failed'] as const;

export const payApprovalRequestSchema = z.object({
  id,
  userId: id,
  assetId: assetIdSchema.min(1).max(32),
  amount,
  rail: z.string(),
  destination,
  networkId: z.string().nullable(),
  clientRef: z.string(),
  teamAccountId: id,
  requiredApprovals: z.number().int().min(1),
  approvalCount: z.number().int().min(0),
  approvedByMe: z.boolean(),
  holdAtSubmit: z.boolean(),
  status: z.enum(PAY_APPROVAL_STATUSES),
  failureCode: z.string().nullable(),
  expiresAt: stamp,
  createdAt: stamp,
  decidedAt: stamp.nullable(),
});

export const payAllowlistEntrySchema = z.object({
  id,
  userId: id,
  group: z.enum(['internal_wallet', 'external_wallet', 'contract']),
  assetId: assetIdSchema.min(1).max(32),
  address: z.string().min(1),
  label: z.string().min(1),
  state: z.enum(['active', 'suspended', 'removed']),
  createdBy: z.string(),
  suspendedReason: z.string().nullable(),
  createdAt: stamp,
  lastUsedAt: stamp.nullable(),
});

const payAllowlistSubjectSchema = z.union([
  z.strictObject({
    group: z.enum(['internal_wallet', 'external_wallet', 'contract']),
    assetId: assetIdSchema,
    address: z.string(),
    label: z.string(),
  }),
  z.strictObject({ enabled: z.boolean(), assetId: assetIdSchema, maxAmount: z.string() }),
  z.strictObject({}),
]);

export const PAY_ALLOWLIST_CHANGE_STATUSES = ['waiting', 'approved', 'cancelled', 'rejected', 'failed'] as const;
export const payAllowlistChangeSchema = z.object({
  id,
  userId: id,
  op: z.enum(['add', 'delete', 'mode_off', 'onetime_policy']),
  entryId: id.nullable(),
  subject: payAllowlistSubjectSchema,
  requestHash: z.string().regex(/^[0-9a-f]{64}$/),
  teamAccountId: id,
  requiredApprovals: z.number().int().min(1),
  approvalCount: z.number().int().min(0),
  approvedByMe: z.boolean(),
  status: z.enum(PAY_ALLOWLIST_CHANGE_STATUSES),
  failureCode: z.string().nullable(),
  createdAt: stamp,
  decidedAt: stamp.nullable(),
});

export const payAllowlistModeSchema = z.object({ userId: id, enabled: z.boolean(), setAt: stamp.nullable() });

export const payAllowlistPolicySchema = z.object({
  userId: id,
  enabled: z.boolean(),
  assetId: assetIdSchema.nullable(),
  maxAmount: z
    .string()
    .regex(/^\d+(\.\d{1,18})?$/)
    .nullable(),
  setAt: stamp.nullable(),
});

export const payAllowlistSetModeResultSchema = z.object({
  mode: payAllowlistModeSchema,
  change: payAllowlistChangeSchema.nullable(),
});
