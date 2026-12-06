/**
 * What the customer app's `features/account/api-key-records-api.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const lastUsed = z.string().refine((value) => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
});
export const record = z
  .object({
    id: z.string(),
    name: z.string(),
    prefix: z.string(),
    scopes: z.array(z.string()),
    lastUsedAt: lastUsed.nullable(),
    revoked: z.boolean(),
    mode: z.enum(['live', 'sandbox']),
    requireSignature: z.boolean(),
    requireNonEmptyIpAllowlist: z.boolean(),
    ipAllowlist: z.array(z.string()),
  })
  .strict();
