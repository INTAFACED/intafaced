import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { stepUpApprovalField } from './bank-call-schemas.js';

export const ownAgentUsageLimitsSchema = z.object({
  alertAt: z.string().nullable(),
  hardLimit: z.string().nullable(),
  email: z.boolean(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  spent: z.string(),
  alertCrossed: z.boolean(),
  alert: z.object({ key: z.string(), spent: z.string() }).nullable(),
  hardLimitReached: z.boolean(),
  hardLimitRoom: z.string().nullable(),
  assetId: assetIdSchema,
});
export type OwnAgentUsageLimits = z.infer<typeof ownAgentUsageLimitsSchema>;

export const ownAgentUsageLimitsInputSchema = z.object({
  id: z.string().min(1).max(64),
  alertAt: z.string().max(64).nullable(),
  hardLimit: z.string().max(64).nullable(),
  email: z.boolean(),
  stepUpApprovalId: stepUpApprovalField,
});
export type OwnAgentUsageLimitsInput = z.infer<typeof ownAgentUsageLimitsInputSchema>;
