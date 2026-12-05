/**
 * What the customer app's `features/session/business-schema.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { unsignedAmountSchema as money } from './wire-amount.js';

/**
 * A business account as svc-bank `bank.business.list` returns it. The session owns it because it reads the list at
 * sign-in, and the rest of the bank's contracts (and their copy) need not load with it; money reads it through the
 * session's entry.
 */
export const businessSchema = z.object({
  id: z.string(),
  name: z.string(),
  assetId: assetIdSchema,
  spendThreshold: money,
  status: z.enum(['active', 'closed']),
  createdAt: z.string(),
});
