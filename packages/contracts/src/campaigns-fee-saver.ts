import { z } from 'zod';
import { id } from './campaigns-base.js';

export const FEE_SAVER_CALLERS = ['svc-trade'] as const;

export const feeSaverAskInputSchema = z
  .object({
    accountId: z.string().uuid(),
    orderKey: z.string().min(3).max(200),
    mode: z.enum(['quote', 'take', 'read']),
  })
  .strict();
export type FeeSaverAskInput = z.infer<typeof feeSaverAskInputSchema>;

export const feeSaverAnswerSchema = z.object({
  coupon: z
    .object({
      voucherId: id,
      code: z.string(),
      discountBps: z.number().int().min(1).max(10_000),
      sequence: z.number().int().positive().nullable(),
    })
    .nullable(),
});
export type FeeSaverAnswer = z.infer<typeof feeSaverAnswerSchema>;
