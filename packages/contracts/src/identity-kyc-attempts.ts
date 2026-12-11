import { z } from 'zod';

export const kycAttemptsSchema = z.object({
  limit: z
    .object({
      maxDenials: z.number().int().min(1),
      windowHours: z.number().int().min(1),
      lockoutHours: z.number().int().min(1),
    })
    .nullable(),
  denialsInWindow: z.number().int().min(0).nullable(),
  lockedUntil: z.string().datetime({ offset: true }).nullable(),
});
export type KycAttempts = z.infer<typeof kycAttemptsSchema>;
