import { z } from 'zod';

export const requestedSchema = z.object({ accepted: z.literal(true) });
export const limitsSchema = z
  .object({
    requestMax: z.number().int().positive(),
    windowSeconds: z.number().int().positive(),
    codeSeconds: z.number().int().positive(),
    secondStepWaitSeconds: z.number().int().nonnegative().nullable(),
  })
  .nullable();
export const deadLinkSchema = z.object({
  sentAt: z.string().datetime({ offset: true }).nullable(),
  worksSeconds: z.number().int().positive().nullable(),
  newGoesTo: z.string().nullable(),
  verified: z.boolean(),
});
export const completedSchema = z.object({
  ok: z.literal(true),
  sessionsEnded: z.number().int().nonnegative(),
  noticeTo: z.string().nullable(),
  changedAt: z.string().datetime({ offset: true }),
});
