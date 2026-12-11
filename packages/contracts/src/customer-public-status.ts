import { z } from 'zod';

export const publishedPostmortemSchema = z.object({
  incidentId: z.string(),
  body: z.string(),
  version: z.number().int(),
  publishedAt: z.string(),
});
export const statusLifecycleSchema = z
  .object({ state: z.string(), reasonCode: z.string().nullish(), observedAt: z.string().nullish() })
  .passthrough();
export const publishedPostmortemsInputSchema = z.object({ limit: z.number().int() });
