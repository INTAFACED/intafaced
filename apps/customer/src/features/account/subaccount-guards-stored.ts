/**
 * What `features/account/subaccount-guards.ts` keeps in this browser (never a service's answer), apart from its calls (moved by
 * tooling/codemod/hand-schemas/run.mjs).
 */
import { z } from 'zod';
import { uuid, subaccountInstant } from '@intafaced/contracts/customer-account-subaccount-guards';

export const subaccountRecord = z
  .object({
    owner: uuid,
    requestId: uuid,
    kind: z.literal('create'),
    createdAt: subaccountInstant,
  })
  .strict();
