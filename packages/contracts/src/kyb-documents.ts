import { z } from 'zod';
import { kybRequirementKeySchema } from './kyb-entity-types.js';

export const KYB_DOCUMENT_STATES = ['missing', 'provided', 'accepted', 'rejected'] as const;
export const kybDocumentStateSchema = z.enum(KYB_DOCUMENT_STATES);
export type KybDocumentState = z.infer<typeof kybDocumentStateSchema>;

const applicationIdSchema = z.string().guid();

export const kybDocumentSchema = z
  .object({
    id: z.string().guid(),
    contentType: z.string().min(1).max(128),
    byteLength: z.number().int().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    uploadedAt: z.string(),
  })
  .strict();
export type KybDocument = z.infer<typeof kybDocumentSchema>;

export const kybDocumentRowSchema = z
  .object({
    key: kybRequirementKeySchema,
    state: kybDocumentStateSchema,
    rejectionReason: z.string().max(1000).nullable(),
    document: kybDocumentSchema.nullable(),
  })
  .strict();
export type KybDocumentRow = z.infer<typeof kybDocumentRowSchema>;

export const kybUploadRulesSchema = z
  .object({
    maxBytes: z.number().int().min(1),
    contentTypes: z.array(z.string().min(1).max(128)).min(1),
  })
  .strict();
export type KybUploadRules = z.infer<typeof kybUploadRulesSchema>;

export const kybDocumentVendorCheckSchema = z
  .object({ status: z.literal('not_connected'), notConnected: z.literal('vendor.kyc') })
  .strict();

export const kybDocumentChecklistViewSchema = z
  .object({
    applicationId: applicationIdSchema,
    uploadRules: kybUploadRulesSchema.nullable(),
    rows: z.array(kybDocumentRowSchema),
    vendorCheck: kybDocumentVendorCheckSchema,
  })
  .strict();
export type KybDocumentChecklistView = z.infer<typeof kybDocumentChecklistViewSchema>;

export const kybDocumentsChecklistInputSchema = z.object({ applicationId: applicationIdSchema }).strict();

export const kybDocumentsUploadInputSchema = z
  .object({
    applicationId: applicationIdSchema,
    key: kybRequirementKeySchema,
    contentType: z.string().trim().min(1).max(128),
    bytesBase64: z.string().min(1).max(40_000_000),
  })
  .strict();

export const kybDocumentsUploadResultSchema = z.object({ row: kybDocumentRowSchema }).strict();

export const KYB_DOCUMENT_VERDICTS = ['accepted', 'rejected'] as const;
export const kybDocumentVerdictSchema = z.enum(KYB_DOCUMENT_VERDICTS);
export type KybDocumentVerdict = z.infer<typeof kybDocumentVerdictSchema>;

const charCount = (text: string): number => [...text].length;

export const kybDocumentReviewInputSchema = z
  .object({
    applicationId: applicationIdSchema,
    documentId: z.string().guid(),
    verdict: kybDocumentVerdictSchema,
    reason: z
      .string()
      .trim()
      .refine((text) => charCount(text) >= 3 && charCount(text) <= 1000, 'a reason is 3 to 1000 characters')
      .nullish(),
  })
  .strict()
  .refine((input) => (input.verdict === 'rejected') === Boolean(input.reason), {
    message: 'a rejection needs a reason, and an acceptance takes none',
    path: ['reason'],
  });
export type KybDocumentReviewInput = z.infer<typeof kybDocumentReviewInputSchema>;

export const kybDocumentReviewRowSchema = kybDocumentRowSchema
  .extend({ reviewedBy: z.string().max(128).nullable(), reviewedAt: z.string().nullable() })
  .strict();
export type KybDocumentReviewRow = z.infer<typeof kybDocumentReviewRowSchema>;

export const kybDocumentReviewViewSchema = z
  .object({
    merchantId: z.string().guid(),
    application: z
      .object({
        applicationId: applicationIdSchema,
        entityType: z.string().min(1).max(64),
        country: z.string().length(2),
        state: z.enum(['draft', 'submitted']),
        submittedAt: z.string().nullable(),
        reviewable: z.boolean(),
      })
      .strict()
      .nullable(),
    rows: z.array(kybDocumentReviewRowSchema),
    vendorCheck: kybDocumentVendorCheckSchema,
  })
  .strict();
export type KybDocumentReviewView = z.infer<typeof kybDocumentReviewViewSchema>;

export const kybDocumentReviewViewInputSchema = z.object({ merchantId: z.string().guid() }).strict();

export const kybDocumentFileInputSchema = z.object({ applicationId: applicationIdSchema, documentId: z.string().guid() }).strict();
export const kybDocumentFileSchema = z
  .object({
    documentId: z.string().guid(),
    key: kybRequirementKeySchema,
    contentType: z.string().min(1).max(128),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    bytesBase64: z.string().min(1),
  })
  .strict();
export type KybDocumentFile = z.infer<typeof kybDocumentFileSchema>;
