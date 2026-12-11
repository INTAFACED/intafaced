import { z } from 'zod';
import { uuid, verificationInstant } from '@intafaced/contracts/customer-account-verification-guards';

export const verificationOriginal = z
  .object({ owner: uuid, kind: z.literal('submit'), requestId: uuid, createdAt: verificationInstant })
  .strict();
