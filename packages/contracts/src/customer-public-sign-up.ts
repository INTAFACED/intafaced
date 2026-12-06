/**
 * What the customer app's `features/public/sign-up.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

/** `auth.signUpStart` and `auth.signUpResend`: the same answer for a new address and a known one, and no session. */
export const signUpAcceptedSchema = z.object({
  accepted: z.literal(true),
  next: z.literal('confirm_email'),
  flowId: z.string().guid(),
  resendAfterSeconds: z.number().int().positive(),
});
