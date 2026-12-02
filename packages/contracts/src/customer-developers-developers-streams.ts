/**
 * What the customer app's `features/developers/developers-streams.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const STREAM_ENDPOINTS = ['public', 'private', 'business'] as const;
export const STREAM_HOST_ROLES = ['primary', 'failover'] as const;
export const streamHostsSchema = z.object({
  endpoints: z.array(z.object({ endpoint: z.enum(STREAM_ENDPOINTS), role: z.enum(STREAM_HOST_ROLES), host: z.string().min(1).nullable() })),
});
export const count = z.number().int().positive().nullable();
export const streamsSchema = z
  .object({
    timing: z
      .object({ heartbeatMs: z.number().int().positive().nullable(), muxIdleMs: z.number().int().positive().nullable() })
      .nullable()
      .optional(),
  })
  .passthrough();
export const policySchema = z
  .object({
    perIp: z.object({ maxConnections: count, stormsBeforeBan: count, banSeconds: count, ban: z.enum(['set', 'unset']) }).optional(),
  })
  .passthrough();
