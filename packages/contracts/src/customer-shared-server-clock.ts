/**
 * What the customer app's `shared/server-clock.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const serverTimeSchema = z.object({ serverTime: z.number() }).passthrough();
