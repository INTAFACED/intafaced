/**
 * What the customer app's `features/charts/screen/studies/data.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const fundingSchema = z.object({
  symbol: z.string(),
  intervalSeconds: z.number().nullable(),
  test: z.boolean(),
  value: z.array(
    z.object({
      fundingAt: z.string(),
      rate: z.string().regex(/^-?\d+(\.\d+)?$/),
      // J-derivatives-08 #6: the period's premium as the venue published it and the rate a year at its interval, each null
      // where the venue publishes none; absent from an older door.
      premium: z
        .string()
        .regex(/^-?\d+(\.\d+)?$/)
        .nullable()
        .optional(),
      annualisedRate: z
        .string()
        .regex(/^-?\d+(\.\d+)?$/)
        .nullable()
        .optional(),
    }),
  ),
});
