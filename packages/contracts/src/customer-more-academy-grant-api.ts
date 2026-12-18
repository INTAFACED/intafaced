import { z } from 'zod';

export const pendingSchema = z
  .object({ id: z.string().min(1), title: z.string(), reference: z.string().optional(), kind: z.string().optional() })
  .strict();
export const timestamp = z
  .string()
  .datetime({ offset: true })
  .refine((value) => Number.isFinite(Date.parse(value)));
export const grantRecord = z.object({
  userId: z.string().guid(),
  certId: z.string().min(1).max(64),
  grantedAt: timestamp,
  idempotencyKey: z.string().min(1),
});
