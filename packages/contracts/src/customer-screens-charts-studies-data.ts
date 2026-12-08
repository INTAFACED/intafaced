/**
 * What the customer app's `features/charts/screen/studies/data.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const fundingSchema = z.object({
  symbol: z.string(),
  intervalSeconds: z.number().nullable(),
  test: z.boolean(),
  value: z.array(z.object({ fundingAt: z.string(), rate: z.string().regex(/^-?\d+(\.\d+)?$/) })),
});
