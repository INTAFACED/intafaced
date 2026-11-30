/**
 * What the customer app's `features/public/password-recovery.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const requestedSchema = z.object({ accepted: z.literal(true) });
/** The owner's request cap (`auth.passwordResetLimits`), or null while the reset is unwired: then no number is named. */
export const limitsSchema = z.object({ requestMax: z.number().int().positive(), windowSeconds: z.number().int().positive() }).nullable();
export const completedSchema = z.object({ ok: z.literal(true) });
