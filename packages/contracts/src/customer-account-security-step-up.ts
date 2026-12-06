/**
 * What the customer app's `features/account/security-step-up.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const begun = z
  .object({
    challengeId: z.string().guid(),
    totp: z.boolean(),
    webauthn: z
      .object({
        challenge: z.string(),
        timeout: z.number().optional(),
        rpId: z.string().optional(),
        allowCredentials: z
          .array(z.object({ type: z.literal('public-key'), id: z.string(), transports: z.array(z.string()).optional() }))
          .optional(),
        userVerification: z.enum(['required', 'preferred', 'discouraged']).optional(),
      })
      .nullable(),
  })
  .passthrough();
export const approved = z.object({ stepUpApprovalId: z.string().min(1) }).passthrough();
