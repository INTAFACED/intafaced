import { z } from 'zod';
import { jsonValueSchema } from './procedure-strict-schema.js';

const submittableKycTierSchema = z.enum(['basic', 'full', 'institutional']);

export const KYC_PROFILE_STEPS = ['residence', 'identity', 'document', 'address', 'upload', 'review'] as const;
export type KycProfileStep = (typeof KYC_PROFILE_STEPS)[number];
export const kycProfileStepNumberSchema = z.number().int().min(1).max(KYC_PROFILE_STEPS.length);

const alpha2 = z.string().regex(/^[A-Z]{2}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
const dateOfBirthShape = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export function isDateOfBirth(value: string): boolean {
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value && value >= '1900-01-01' && at.getTime() <= Date.now();
}
const dateOfBirth = dateOfBirthShape.refine(isDateOfBirth, 'not a valid date of birth');
export const kycDocumentTypeCodeSchema = z.string().regex(/^[a-z][a-z0-9_]{1,63}$/);

const fieldsOf = <D extends z.ZodType<string>>(dateOfBirth: D) =>
  z
    .object({
      residence: alpha2.nullable(),
      nationality: alpha2.nullable(),
      legalName: text(200).nullable(),
      localName: text(200).nullable(),
      dateOfBirth: dateOfBirth.nullable(),
      documentType: kycDocumentTypeCodeSchema.nullable(),
      documentNumber: text(64).nullable(),
      addressLine: text(200).nullable(),
      city: text(100).nullable(),
      postalCode: text(20).nullable(),
      documentId: z.string().uuid().nullable(),
    })
    .strict();
export const kycProfileFieldsSchema = fieldsOf(dateOfBirth);
const kycProfileFieldsShape = fieldsOf(dateOfBirthShape);
export type KycProfileFields = z.infer<typeof kycProfileFieldsSchema>;

export const kycProfileStepFieldsSchemas = {
  residence: z.object({ residence: alpha2, nationality: alpha2 }).strict(),
  identity: z.object({ legalName: text(200), localName: text(200).nullable(), dateOfBirth }).strict(),
  document: z.object({ documentType: kycDocumentTypeCodeSchema, documentNumber: text(64) }).strict(),
  address: z.object({ addressLine: text(200), city: text(100), postalCode: text(20) }).strict(),
} as const;
export type KycProfileFieldStep = keyof typeof kycProfileStepFieldsSchemas;

export const kycProfileUploadCapsSchema = z.object({
  maxBytes: z.number().int().min(1),
  contentTypes: z.array(z.string().min(1).max(128)).min(1),
});
export type KycProfileUploadCaps = z.infer<typeof kycProfileUploadCapsSchema>;

export const kycProfileDraftSchema = z.object({
  tier: submittableKycTierSchema,
  step: kycProfileStepNumberSchema,
  version: z.number().int().min(1),
  fields: kycProfileFieldsShape,
  recordId: z.string().uuid().nullable(),
  updatedAt: z.string().datetime({ offset: true }),
});
export type KycProfileDraft = z.infer<typeof kycProfileDraftSchema>;
export const draftBirthDateReal = (draft: KycProfileDraft | null): boolean =>
  draft?.fields.dateOfBirth == null || isDateOfBirth(draft.fields.dateOfBirth);
export const kycProfileDraftExactSchema = kycProfileDraftSchema.refine(draftBirthDateReal, 'not a valid date of birth');

export const kycProfileSchema = z.object({
  draft: kycProfileDraftSchema.nullable(),
  unreadableDraft: z.boolean(),
  uploadCaps: kycProfileUploadCapsSchema.nullable(),
  documentCheck: z.enum(['connected', 'not_connected']),
});
export type KycProfile = z.infer<typeof kycProfileSchema>;

export const kycProfileStartInputSchema = z.object({ tier: submittableKycTierSchema }).strict();
export const kycProfileSaveStepInputSchema = z
  .object({
    step: z.enum(['residence', 'identity', 'document', 'address']),
    version: z.number().int().min(1),
    fields: z.record(z.string(), jsonValueSchema),
  })
  .strict();
export const kycProfileUploadInputSchema = z
  .object({
    version: z.number().int().min(1),
    contentType: z.string().min(1).max(128),
    bytesBase64: z.string().min(1).max(14_000_000),
  })
  .strict();
export const kycProfileSubmitInputSchema = z.object({ version: z.number().int().min(1) }).strict();

export const kycProfileSubmissionSchema = z.object({
  recordId: z.string().uuid(),
  userId: z.string().uuid(),
  tier: submittableKycTierSchema,
  fields: kycProfileFieldsShape,
  submittedAt: z.string().datetime({ offset: true }),
});
export type KycProfileSubmission = z.infer<typeof kycProfileSubmissionSchema>;
export const submissionBirthDateReal = (submission: KycProfileSubmission): boolean =>
  submission.fields.dateOfBirth == null || isDateOfBirth(submission.fields.dateOfBirth);

export const kycProfileGetInputSchema = z
  .object({
    recordId: z.string().uuid(),
    confirmOperatorId: z.string().max(128).nullish(),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  })
  .strict();

export const kycDocumentTypesInputSchema = z.object({ country: alpha2 }).strict();
export const kycDocumentTypesSchema = z.object({
  country: alpha2,
  published: z.boolean(),
  types: z.array(z.object({ type: kycDocumentTypeCodeSchema, label: z.string().min(1).max(120), originalRequired: z.boolean() })),
});
export type KycDocumentTypes = z.infer<typeof kycDocumentTypesSchema>;
