/**
 * What the customer app's `features/pay/portal/access/step-up-store.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const mintedSchema = z.object({
  accessToken: z.string().min(1),
  expiresAt: z.string().min(1),
  scopes: z.array(z.string()),
  refreshable: z.literal(false),
});
