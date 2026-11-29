/**
 * What the customer app's `features/public/status.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const publishedPostmortemSchema = z.object({
  incidentId: z.string(),
  body: z.string(),
  version: z.number().int(),
  publishedAt: z.string(),
});
