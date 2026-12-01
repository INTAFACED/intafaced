/**
 * What the customer app's `features/account/change-password.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

/**
 * Change password from Security. Backed by `identity` `auth.changePassword` ({ currentPassword, newPassword }).
 * Server rules (auth-service `changePassword`): a signed-in user session only, a second-factor session when the
 * account has a second factor, the current password re-checked, the new one differing from it. On success every
 * OTHER session is revoked and the caller's own stays. No password is kept here: the form reads it at send time.
 */
export const changedSchema = z.object({ ok: z.literal(true) });
