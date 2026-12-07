/**
 * What `features/account/verification-guards.ts` keeps in this browser (never a service's answer), apart from its calls (moved by
 * tooling/codemod/hand-schemas/run.mjs).
 */
import { z } from 'zod';
import { uuid, verificationInstant } from '@intafaced/contracts/customer-account-verification-guards';

export const verificationOriginal = z
  .object({ owner: uuid, kind: z.literal('submit'), requestId: uuid, createdAt: verificationInstant })
  .strict();
