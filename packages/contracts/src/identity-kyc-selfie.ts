import { z } from 'zod';
import { kycProfileUploadCapsSchema } from './identity-kyc-profile.js';

const handoffToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const actionName = z.string().regex(/^[a-z][a-z0-9_.]{1,63}$/);

export const kycSelfieSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['provided', 'accepted', 'rejected']),
  via: z.enum(['this_device', 'handoff']),
  createdAt: z.string().datetime({ offset: true }),
});
export type KycSelfie = z.infer<typeof kycSelfieSchema>;

export const kycSelfieForComplianceSchema = kycSelfieSchema.extend({
  documentId: z.string().uuid(),
  captureCheck: z.literal('not_checked'),
  decidedAt: z.string().datetime({ offset: true }).nullable(),
});
export type KycSelfieForCompliance = z.infer<typeof kycSelfieForComplianceSchema>;

export const kycSelfieDecisionSchema = z.enum(['accepted', 'rejected']);
export type KycSelfieDecision = z.infer<typeof kycSelfieDecisionSchema>;

export const kycSelfieDecideInputSchema = z
  .object({
    selfieId: z.string().uuid(),
    decision: kycSelfieDecisionSchema,
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  })
  .strict();

export const kycSelfieReadSchema = z.object({
  latest: kycSelfieSchema.nullable(),
  faceCheck: z.literal('not_connected'),
  liveness: z.object({
    check: z.literal('not_connected'),
    recheckFor: z.array(actionName).nullable(),
  }),
  handoffTtlSeconds: z.number().int().positive().nullable(),
  uploadCaps: kycProfileUploadCapsSchema.nullable(),
});
export type KycSelfieRead = z.infer<typeof kycSelfieReadSchema>;

export const kycSelfieSubmitInputSchema = z
  .object({
    contentType: z.string().min(1).max(128),
    bytesBase64: z.string().min(1).max(14_000_000),
    handoff: handoffToken.optional(),
  })
  .strict();

export const kycSelfieHandoffSchema = z.object({
  token: handoffToken,
  expiresAt: z.string().datetime({ offset: true }),
});
export type KycSelfieHandoff = z.infer<typeof kycSelfieHandoffSchema>;

export const kycSelfieHandoffCheckInputSchema = z.object({ token: handoffToken }).strict();
export const kycSelfieHandoffCheckSchema = z.object({
  state: z.enum(['open', 'used', 'expired']),
  expiresAt: z.string().datetime({ offset: true }),
});
export type KycSelfieHandoffCheck = z.infer<typeof kycSelfieHandoffCheckSchema>;
