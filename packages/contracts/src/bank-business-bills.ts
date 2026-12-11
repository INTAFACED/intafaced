import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { businessTeamRuleSchema } from './bank-business-team.js';

export const BUSINESS_BILL_STATUSES = ['inbox', 'awaiting_approval', 'approved', 'scheduled', 'paying', 'paid'] as const;
export const BUSINESS_BILL_PAYMENT_STATUSES = ['scheduled', 'sending', 'sent', 'cancelled', 'declined', 'returned'] as const;
export const BUSINESS_BILL_RETURN_REASONS = ['account_closed', 'account_not_found', 'name_mismatch', 'refused_by_payee_bank'] as const;

const amount = z.string().regex(/^-?\d+(\.\d+)?$/);
const iso = z.string().datetime();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const businessBillExtractionSchema = z
  .object({
    reader: z.string(),
    label: z.string(),
    vendor: z.string().nullable(),
    reference: z.string().nullable(),
    amount: amount.nullable(),
    dueDate: day.nullable(),
  })
  .strict();

const summary = {
  id: z.string(),
  vendor: z.string().nullable(),
  reference: z.string().nullable(),
  amount: amount.nullable(),
  dueDate: day.nullable(),
  createdAt: iso,
};

export const businessBillSummarySchema = z.object(summary).strict();

export const businessBillPaymentSchema = z
  .object({
    id: z.string(),
    billId: z.string(),
    attempt: z.number().int(),
    madeByHandle: z.string(),
    assetId: assetIdSchema,
    amount,
    scheduledFor: day.nullable(),
    status: z.enum(BUSINESS_BILL_PAYMENT_STATUSES),
    partnerKey: z.string(),
    partnerMoveId: z.string().nullable(),
    partnerReason: z.string().nullable(),
    partnerReasonText: z.string().nullable(),
    returnKey: z.string(),
    returnMoveId: z.string().nullable(),
    splits: z.array(z.object({ category: z.string(), amount }).strict()),
    createdAt: iso,
    sentAt: iso.nullable(),
    cancelledAt: iso.nullable(),
    answeredAt: iso.nullable(),
  })
  .strict();

export const businessBillSchema = z
  .object({
    ...summary,
    accountId: z.string(),
    assetId: assetIdSchema,
    fileName: z.string(),
    contentType: z.string(),
    fileSize: z.number().int(),
    fileSha256: z.string(),
    createdByHandle: z.string(),
    extracted: businessBillExtractionSchema.nullable(),
    status: z.enum(BUSINESS_BILL_STATUSES),
    round: z.number().int(),
    approvalsNeeded: z.number().int(),
    preapproved: z.boolean(),
    rule: businessTeamRuleSchema.nullable(),
    submittedByHandle: z.string().nullable(),
    approvals: z.array(z.object({ userId: z.string(), handle: z.string(), approvedAt: iso }).strict()),
    duplicateOf: businessBillSummarySchema.nullable(),
    duplicateCleared: z.boolean(),
    back: z.object({ reason: z.string(), text: z.string() }).strict().nullable(),
    payments: z.array(businessBillPaymentSchema),
  })
  .strict();

export const businessBillLimitsSchema = z
  .object({ perPayment: amount.nullable(), daily: amount.nullable(), monthly: amount.nullable() })
  .strict();

export const businessBillVendorSchema = z.object({ name: z.string(), cap: amount, createdAt: iso }).strict();

export const businessBillSettingsSchema = z
  .object({
    assetId: assetIdSchema,
    reader: z.object({ id: z.string(), label: z.string() }).strict().nullable(),
    vendors: z.array(businessBillVendorSchema),
    limits: businessBillLimitsSchema,
  })
  .strict();

export type BusinessBill = z.infer<typeof businessBillSchema>;
export type BusinessBillPayment = z.infer<typeof businessBillPaymentSchema>;
export type BusinessBillSettings = z.infer<typeof businessBillSettingsSchema>;
