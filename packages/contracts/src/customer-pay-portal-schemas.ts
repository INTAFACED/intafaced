import { z } from 'zod';
import { kybStatusSchema } from './pay-merchant-ops-procedures.js';

export const onboardingDraftFieldsSchema = z.object({
  legalName: z.string(),
  displayName: z.string(),
  country: z.string(),
  businessType: z.string(),
  website: z.string(),
  contactEmail: z.string(),
  expectedVolume: z.string(),
});
export const merchantRecordSchema = z
  .object({
    id: z.string(),
    userId: z.string(),
    mode: z.enum(['gateway', 'psp', 'payfac']),
    status: z.enum(['pending', 'active', 'suspended', 'closed']),
    kybStatus: kybStatusSchema,
    kybRef: z.string().nullable(),
    feeBps: z.number().nullable(),
    starterFee: z
      .object({ bps: z.number().int().min(0).max(10_000), source: z.literal('local_test') })
      .nullable()
      .optional(),
  })
  .nullable();
export const page = <T extends z.ZodTypeAny>(item: T) => z.object({ items: z.array(item), nextCursor: z.string().nullable() });
