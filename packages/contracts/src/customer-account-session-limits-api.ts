/**
 * What the customer app's `features/account/session-limits-api.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const sessionSettings = z.object({
  owner: z.object({ idleSeconds: z.number().int().nullable(), maxDevices: z.number().int().nullable() }),
  own: z.object({ idleSeconds: z.number().int().nullable() }),
  range: z.object({ minSeconds: z.number().int(), maxSeconds: z.number().int() }),
  appliedIdleSeconds: z.number().int().nullable(),
  absoluteSeconds: z.number().int(),
});
