import { z } from 'zod';

export const identityLearnerCardInputSchema = z
  .object({
    email: z.string().trim().min(3).max(320).optional(),
    handle: z.string().trim().min(3).max(32).optional(),
    userId: z.string().guid().optional(),
  })
  .strict();
export type IdentityLearnerCardInput = z.infer<typeof identityLearnerCardInputSchema>;

export const identityLearnerCardSchema = z
  .object({
    id: z.string().guid(),
    handle: z.string(),
    emailMasked: z.string(),
    status: z.enum(['active', 'frozen', 'closed']),
    created: z.string().datetime({ offset: true }),
    signIns: z
      .object({
        total: z.number().int().nonnegative(),
        last30Days: z.number().int().nonnegative(),
        lastAt: z.string().datetime({ offset: true }).nullable(),
      })
      .strict(),
  })
  .strict();
export type IdentityLearnerCard = z.infer<typeof identityLearnerCardSchema>;

export const identityLearnerCardResultSchema = z.object({ card: identityLearnerCardSchema.nullable() }).strict();
