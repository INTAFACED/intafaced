/**
 * What the customer app's `shared/language-sync.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const ACCOUNT_DISPLAY_NAMESPACE = 'account.display' as const;
export const displaySchema = z
  .object({
    namespace: z.literal(ACCOUNT_DISPLAY_NAMESPACE),
    version: z.number().int(),
    value: z.object({ locale: z.string().nullable(), displayCurrency: z.string().nullable() }).strict().nullable(),
  })
  .strict();
