import { z } from 'zod';
import { id, iso } from './campaigns-base.js';

export const TRIAL_PASS_REFUSAL_CODES = [
  'campaigns.trial_pass_invalid',
  'campaigns.trial_pass_unset',
  'campaigns.not_trial_pass',
  'campaigns.trial_pass_refused',
  'campaigns.trial_pass_unreachable',
] as const;

export const campaignTrialPassSchema = z
  .object({
    tierId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_.-]{1,64}$/)
      .refine((tier) => tier !== 'regular', 'a pass grants a tier above regular')
      .nullable(),
    seconds: z
      .number()
      .int()
      .min(60)
      .max(366 * 86_400)
      .nullable(),
  })
  .strict();
export type CampaignTrialPass = z.infer<typeof campaignTrialPassSchema>;

export const trialPassGrantInputSchema = z.object({ campaignId: id, accountId: id, reason: z.string().trim().min(3).max(500) }).strict();

export const trialPassSchema = z
  .object({
    passKey: z.string(),
    campaignId: id,
    tierId: z.string(),
    startsAt: iso,
    endsAt: iso,
    grantedAt: iso,
    endedAt: iso.nullable(),
    endReason: z.enum(['expired', 'replaced']).nullable(),
    replacedBy: z.string().nullable(),
  })
  .strict();
export type TrialPass = z.infer<typeof trialPassSchema>;
export const trialPassGrantSchema = z
  .object({ pass: trialPassSchema, granted: z.boolean(), replaced: trialPassSchema.nullable() })
  .strict();
export type TrialPassGrant = z.infer<typeof trialPassGrantSchema>;
