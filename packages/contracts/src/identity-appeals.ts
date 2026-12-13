import { z } from 'zod';
import { withOwnerProof } from './identity-call-schemas.js';
import { kycReasonCodeSchema } from './identity-kyc-cases.js';

export const APPEAL_STATUSES = ['submitted', 'in_review', 'upheld', 'lifted', 'withdrawn'] as const;
export const appealStatusSchema = z.enum(APPEAL_STATUSES);
export type AppealStatus = z.infer<typeof appealStatusSchema>;

export const APPEALABLE_RESTRICTIONS = ['trading_restricted', 'staff_freeze'] as const;
export const appealRestrictionSchema = z.enum(APPEALABLE_RESTRICTIONS);
export type AppealRestriction = z.infer<typeof appealRestrictionSchema>;

export const APPEAL_TEXT_MAX = 2000;

export const appealSubmitInputSchema = z
  .object({
    restriction: appealRestrictionSchema,
    text: z.string().trim().min(1).max(APPEAL_TEXT_MAX),
    clientRequestId: z.string().min(1).max(128),
  })
  .strict();
export type AppealSubmitInput = z.infer<typeof appealSubmitInputSchema>;

export const appealSubmitSignedOutInputSchema = withOwnerProof(
  {
    identifier: z.string().trim().min(1).max(320),
    text: z.string().trim().min(1).max(APPEAL_TEXT_MAX),
    clientRequestId: z.string().min(1).max(128),
  },
  1024,
);
export type AppealSubmitSignedOutInput = z.infer<typeof appealSubmitSignedOutInputSchema>;

export const appealDecisionReasonSchema = z
  .object({ code: kycReasonCodeSchema, text: z.string().min(1).nullable(), guidance: z.string().min(1).nullable() })
  .strict();

export const appealSchema = z
  .object({
    id: z.string().uuid(),
    restriction: appealRestrictionSchema,
    status: appealStatusSchema,
    text: z.string(),
    submittedAt: z.string().datetime({ offset: true }),
    decidedAt: z.string().datetime({ offset: true }).nullable(),
    decision: z
      .object({ outcome: z.enum(['lifted', 'upheld']), reason: appealDecisionReasonSchema })
      .strict()
      .nullable(),
    version: z.string().regex(/^\d+$/),
  })
  .strict();
export type Appeal = z.infer<typeof appealSchema>;

export const appealsMineSchema = z
  .object({
    windowDays: z.number().int().positive().nullable(),
    appeals: z.array(appealSchema),
  })
  .strict();
export type AppealsMine = z.infer<typeof appealsMineSchema>;

export const appealForStaffSchema = appealSchema
  .extend({
    userId: z.string().uuid(),
    restrictedBy: z.string().uuid().nullable(),
    decidedBy: z.string().uuid().nullable(),
    restrictionVersion: z.string().regex(/^\d+$/),
  })
  .strict();
export type AppealForStaff = z.infer<typeof appealForStaffSchema>;

export const appealDecideInputSchema = z
  .object({
    appealId: z.string().uuid(),
    decision: z.enum(['lift', 'uphold']),
    reasonCode: kycReasonCodeSchema,
    expectedVersion: z.string().regex(/^\d+$/),
    approvalId: z.string().min(1).max(128).optional(),
    restrictionVersion: z.string().regex(/^\d+$/).optional(),
  })
  .strict()
  .refine((input) => (input.decision === 'lift') === (input.approvalId !== undefined && input.restrictionVersion !== undefined), {
    message: 'A lift carries approvalId and restrictionVersion; an uphold carries neither',
  });
export type AppealDecideInput = z.infer<typeof appealDecideInputSchema>;

export function appealLiftReason(appealId: string): string {
  return `appeal:${appealId.toLowerCase()}`;
}
