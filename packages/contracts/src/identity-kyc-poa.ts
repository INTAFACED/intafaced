import { z } from 'zod';
import { kycProfileUploadCapsSchema } from './identity-kyc-profile.js';

const alpha2 = z.string().regex(/^[A-Z]{2}$/);
const typeCode = z.string().regex(/^[a-z][a-z0-9_]{1,63}$/);
const listed = z.object({ type: typeCode, label: z.string().min(1).max(120) });

export const kycPoaSubmissionSchema = z.object({
  id: z.string().uuid(),
  type: typeCode,
  label: z.string().min(1).max(120).nullable(),
  country: alpha2,
  issuedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(['submitted', 'accepted', 'rejected']),
  countryMismatch: z.boolean(),
  createdAt: z.string().datetime({ offset: true }),
});
export type KycPoaSubmission = z.infer<typeof kycPoaSubmissionSchema>;

export const kycPoaReadInputSchema = z.object({ country: alpha2.optional() }).strict();
export const kycPoaReadSchema = z.object({
  requested: z.boolean(),
  residence: alpha2.nullable(),
  maxAgeDays: z.number().int().min(1).nullable(),
  documents: z.object({
    country: alpha2.nullable(),
    published: z.boolean(),
    accepted: z.array(listed),
    rejected: z.array(listed),
  }),
  latest: kycPoaSubmissionSchema.nullable(),
  uploadCaps: kycProfileUploadCapsSchema.nullable(),
});
export type KycPoaRead = z.infer<typeof kycPoaReadSchema>;

export const kycPoaSubmitInputSchema = z
  .object({
    type: typeCode,
    country: alpha2,
    issuedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    contentType: z.string().min(1).max(128),
    bytesBase64: z.string().min(1).max(14_000_000),
  })
  .strict();
