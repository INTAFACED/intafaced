import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const BUSINESS_BULK_RUN_STATUSES = ['draft', 'awaiting_approval', 'sending', 'sent', 'declined'] as const;
export const BUSINESS_BULK_LINE_CODES = [
  'columns_invalid',
  'name_missing',
  'iban_invalid',
  'amount_invalid',
  'asset_mismatch',
  'duplicate_line',
] as const;
export const BUSINESS_CONTRACTOR_BATCH_STATUSES = ['awaiting_approval', 'sending', 'sent', 'declined', 'refused'] as const;
export const BUSINESS_INVOICE_STATUSES = ['open', 'in_batch', 'paid'] as const;
export const BUSINESS_PAYROLL_RUN_STATUSES = ['awaiting_signature', 'signed'] as const;

const amount = z.string().regex(/^-?\d+(\.\d+)?$/);
const iso = z.string().datetime();
const approval = z.object({ userId: z.string(), approvedAt: iso }).strict();

export const businessBulkRunSchema = z
  .object({
    id: z.string(),
    accountId: z.string(),
    assetId: assetIdSchema,
    fileSha256: z.string(),
    status: z.enum(BUSINESS_BULK_RUN_STATUSES),
    total: amount,
    lines: z.array(
      z.object({ line: z.number().int(), name: z.string(), iban: z.string(), amount, reference: z.string().nullable() }).strict(),
    ),
    issues: z.array(
      z.object({ line: z.number().int(), code: z.enum(BUSINESS_BULK_LINE_CODES), detail: z.string(), raw: z.string() }).strict(),
    ),
    threshold: amount.nullable(),
    approvalsNeeded: z.number().int(),
    confirmedBy: z.string().nullable(),
    approvals: z.array(approval),
    partnerKey: z.string(),
    partnerMoveId: z.string().nullable(),
    partnerPayees: z.number().int().nullable(),
    partnerReason: z.string().nullable(),
    partnerReasonText: z.string().nullable(),
    createdAt: iso,
    sentAt: iso.nullable(),
  })
  .strict();

export const businessContractorInvoiceSchema = z
  .object({
    id: z.string(),
    contractorId: z.string(),
    number: z.string(),
    assetId: assetIdSchema,
    amount,
    dueDate: z.string().nullable(),
    status: z.enum(BUSINESS_INVOICE_STATUSES),
    createdAt: iso,
  })
  .strict();

export const businessContractorSchema = z
  .object({
    id: z.string(),
    accountId: z.string(),
    name: z.string(),
    email: z.string().nullable(),
    ibanLast4: z.string().nullable(),
    walletAddress: z.string().nullable(),
    onboarded: z.enum(['business', 'self']),
    invoices: z.array(businessContractorInvoiceSchema),
    createdAt: iso,
  })
  .strict();

export const businessContractorBatchSchema = z
  .object({
    id: z.string(),
    accountId: z.string(),
    assetId: assetIdSchema,
    total: amount,
    status: z.enum(BUSINESS_CONTRACTOR_BATCH_STATUSES),
    approvalsNeeded: z.number().int(),
    ruleId: z.string().nullable(),
    createdBy: z.string(),
    approvals: z.array(approval),
    lines: z.array(z.object({ invoiceId: z.string(), contractorName: z.string(), number: z.string(), amount }).strict()),
    partnerKey: z.string(),
    partnerMoveId: z.string().nullable(),
    partnerPayees: z.number().int().nullable(),
    refusalCode: z.string().nullable(),
    partnerReasonText: z.string().nullable(),
    createdAt: iso,
    sentAt: iso.nullable(),
  })
  .strict();

export const businessContractorInviteSchema = z.object({ inviteId: z.string(), token: z.string() }).strict();
export const businessContractorInviteInfoSchema = z.object({ businessName: z.string(), open: z.boolean() }).strict();
export const businessContractorJoinedSchema = z.object({ contractorId: z.string(), businessName: z.string() }).strict();

export const businessPayrollWalletSchema = z.object({ address: z.string(), connectedAt: iso }).strict();
export const businessPayrollWalletOfferSchema = z.object({ offerId: z.string(), message: z.string() }).strict();

export const businessPayrollRunSchema = z
  .object({
    id: z.string(),
    payrollId: z.string(),
    period: z.string(),
    runKey: z.string(),
    walletAddress: z.string(),
    message: z.string(),
    total: amount,
    status: z.enum(BUSINESS_PAYROLL_RUN_STATUSES),
    signature: z.string().nullable(),
    signedAt: iso.nullable(),
    payslips: z.array(
      z.object({ contractorId: z.string(), name: z.string(), walletAddress: z.string(), assetId: assetIdSchema, amount }).strict(),
    ),
    createdAt: iso,
  })
  .strict();

export const businessCryptoPayrollSchema = z
  .object({
    id: z.string(),
    accountId: z.string(),
    name: z.string(),
    assetId: assetIdSchema,
    dayOfMonth: z.number().int(),
    members: z.array(z.object({ contractorId: z.string(), name: z.string(), walletAddress: z.string().nullable(), amount }).strict()),
    runs: z.array(businessPayrollRunSchema),
    createdAt: iso,
  })
  .strict();

export type BusinessBulkRun = z.infer<typeof businessBulkRunSchema>;
export type BusinessContractor = z.infer<typeof businessContractorSchema>;
export type BusinessContractorBatch = z.infer<typeof businessContractorBatchSchema>;
export type BusinessCryptoPayroll = z.infer<typeof businessCryptoPayrollSchema>;
export type BusinessPayrollRun = z.infer<typeof businessPayrollRunSchema>;
