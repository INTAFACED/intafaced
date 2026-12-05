/**
 * What the customer app's `features/session/session-restore.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

/**
 * What the page holds about a sign-in. There is no refresh token here, on purpose: the server keeps it in the HttpOnly
 * `ifc_rt` cookie, which page script cannot read. zod drops unknown keys, so a `refreshToken` in any JSON reply is
 * discarded at parse time and never reaches memory, storage or a log line.
 */
export const sessionSchema = z.object({
  accessToken: z.string().min(1),
  expiresAt: z.string().datetime({ offset: true }),
  userId: z.string().guid(),
  /**
   * Set while this tab acts as one of the person's own sub-accounts (`auth.subAccountSession`). The refresh cookie stays
   * the main account's: a refresh answers for the main account, and the controller asks for the sub-account again.
   */
  subAccountId: z.string().guid().optional(),
  subAccountLabel: z.string().optional(),
});
