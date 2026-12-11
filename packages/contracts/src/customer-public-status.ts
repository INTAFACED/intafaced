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
/** A market's lifecycle as the public markets read carries it (`/markets`), beside the engine's own market fields. */
export const statusLifecycleSchema = z
  .object({ state: z.string(), reasonCode: z.string().nullish(), observedAt: z.string().nullish() })
  .passthrough();
/** What `statusPage.postmortems.published` takes: how many to read. */
export const publishedPostmortemsInputSchema = z.object({ limit: z.number().int() });
