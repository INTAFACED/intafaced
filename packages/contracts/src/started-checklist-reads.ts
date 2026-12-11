import { z } from 'zod';

export const startedPasskeysSchema = z.array(z.object({ credentialId: z.string() }).passthrough());
export const startedAlertsSchema = z
  .object({ items: z.array(z.object({ kind: z.string(), status: z.string() }).passthrough()) })
  .passthrough();
export const startedHistorySchema = z
  .object({ items: z.array(z.object({ id: z.string() }).passthrough()), nextCursor: z.string().nullable().optional() })
  .passthrough();
