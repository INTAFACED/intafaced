import { z } from 'zod';
import { id } from './customer-pay-schemas.js';
import { amount } from './pay-merchant-ops-procedures.js';

export const cycleSchema = z.object({
  occurrence: z.number().int().nonnegative(),
  amount,
  status: z.enum(['pending', 'invoiced', 'settled', 'rejected', 'skipped']),
  idempotencyKey: z.string().nullable(),
  attemptCount: z.number().int().positive(),
  rejectionCode: z.string().nullable(),
  paymentId: id.nullable(),
  exhausted: z.boolean(),
  settledAt: z.string().nullable(),
  notifyStatus: z.enum(['attempted', 'skipped_unwired', 'failed']).nullable(),
  notifyCode: z.string().nullable(),
});
