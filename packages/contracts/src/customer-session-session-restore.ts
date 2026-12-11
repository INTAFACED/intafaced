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
  subAccountId: z.string().guid().optional(),
  subAccountLabel: z.string().optional(),
});
