import { z } from 'zod';

const alpha2 = z.string().regex(/^[A-Z]{2}$/);

export const kycTradingChecksSchema = z.object({
  state: z.enum(['not_run', 'cleared', 'held']),
  country: alpha2.nullable(),
  listSet: z.boolean(),
});
export type KycTradingChecks = z.infer<typeof kycTradingChecksSchema>;

export const kycTradingChecksRunInputSchema = z
  .object({
    legalName: z.string().trim().min(2).max(200),
    country: alpha2,
    confirmed: z.literal(true),
  })
  .strict();
export type KycTradingChecksRunInput = z.infer<typeof kycTradingChecksRunInputSchema>;

export const kycTradingChecksResultSchema = z.object({ state: z.enum(['cleared', 'held']) });
export type KycTradingChecksResult = z.infer<typeof kycTradingChecksResultSchema>;
