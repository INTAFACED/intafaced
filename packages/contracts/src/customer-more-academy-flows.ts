import { z } from 'zod';

export const isoDate = z.string().datetime({ offset: true });
export const ref = z.string().min(1);
export const enrolmentRow = z.object({ userId: z.string().guid(), pathSlug: ref, enrolledAt: isoDate });
export const attemptSchema = z.union([
  z.object({
    slug: ref,
    score: z.number().int().nonnegative(),
    maxScore: z.number().int().nonnegative(),
    pass: z.boolean(),
    submittedAt: isoDate,
    hiddenUntil: z.null(),
  }),
  z.object({ slug: ref, score: z.null(), maxScore: z.null(), pass: z.null(), submittedAt: isoDate, hiddenUntil: isoDate }),
]);
