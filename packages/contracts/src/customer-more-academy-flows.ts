/**
 * What the customer app's `features/more/academy-flows.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const isoDate = z.string().datetime({ offset: true });
export const ref = z.string().min(1);
export const enrolmentRow = z.object({ userId: z.string().guid(), pathSlug: ref, enrolledAt: isoDate });
/** One attempt, as the attempts list returns it: scored, or with its result hidden until a date (AC-progress-02). */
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
