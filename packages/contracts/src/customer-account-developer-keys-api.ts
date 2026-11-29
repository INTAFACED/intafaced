/**
 * What the customer app's `features/account/developer-keys-api.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

/** The organisations the person belongs to; the key page shows each one's developer area (DV-console-01). */
export const orgsOut = z.object({ orgs: z.array(z.object({ id: z.string(), name: z.string(), role: z.string() })) });
