import { z } from 'zod';

export const KYC_CASE_STATES = ['submitted', 'approved', 'rejected', 'expired'] as const;
export const kycCaseStateSchema = z.enum(KYC_CASE_STATES);
export type KycCaseState = z.infer<typeof kycCaseStateSchema>;

export const kycReasonCodeSchema = z.string().regex(/^[a-z][a-z0-9_]{1,63}$/);

const isoSchema = z.string().datetime({ offset: true });

export const kycCaseSchema = z.object({
  id: z.string().guid(),
  recordId: z.string().guid(),
  tier: z.enum(['none', 'basic', 'full', 'institutional']),
  jurisdiction: z.string().max(64),
  state: kycCaseStateSchema,
  version: z.number().int().min(1),
  followsCaseId: z.string().guid().nullable(),
  submittedAt: isoSchema,
  decidedAt: isoSchema.nullable(),
  expiresAt: isoSchema.nullable(),
  reason: z.object({ code: kycReasonCodeSchema, text: z.string().min(1).nullable(), guidance: z.string().min(1).nullable() }).nullable(),
  note: z.string().min(1).max(500).nullable(),
  history: z.array(z.object({ version: z.number().int().min(1), state: kycCaseStateSchema, at: isoSchema })).min(1),
});
export type KycCase = z.infer<typeof kycCaseSchema>;

export const kycHistoryOutputSchema = z.object({ cases: z.array(kycCaseSchema) });
export type KycHistory = z.infer<typeof kycHistoryOutputSchema>;

export const kycStaffCaseSchema = kycCaseSchema.extend({
  screeningHeld: z.boolean(),
});
export type KycStaffCase = z.infer<typeof kycStaffCaseSchema>;

export const kycHistoryForOutputSchema = z.object({ cases: z.array(kycStaffCaseSchema) });
export type KycHistoryFor = z.infer<typeof kycHistoryForOutputSchema>;
