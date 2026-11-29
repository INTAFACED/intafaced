/**
 * What the customer app's `features/pay/portal/schemas.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { kybStatusSchema } from './pay-merchant-ops-procedures.js';

export const merchantCreatedSchema = z.object({ id: z.string(), userId: z.string(), mode: z.string(), feeBps: z.number().nullable() });
export const destinationSchema = z.object({ kind: z.string(), ref: z.string(), railId: z.string() });
/** svc-pay `merchant.onboardingDraft`: the business step's saved fields, or null when nothing is saved. */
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
/** One page of a list read: its items and the cursor to continue from. */
export const page = <T extends z.ZodTypeAny>(item: T) => z.object({ items: z.array(item), nextCursor: z.string().nullable() });
