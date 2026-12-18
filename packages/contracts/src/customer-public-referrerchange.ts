import { z } from 'zod';

export const rebindSchema = z.object({
  requestId: z.string().uuid(),
  state: z.enum(['submitted', 'under_review', 'approved', 'rejected', 'withdrawn', 'expired']),
  fromReferrerId: z.string().uuid().nullable(),
  toReferrerId: z.string().uuid(),
  reason: z.string(),
  decisionReason: z.string().nullable(),
  createdAt: z.string().datetime({ offset: true }),
  reviewEndsAt: z.string().datetime({ offset: true }).nullable(),
  decidedAt: z.string().datetime({ offset: true }).nullable(),
  appliedAt: z.string().datetime({ offset: true }).nullable(),
});
