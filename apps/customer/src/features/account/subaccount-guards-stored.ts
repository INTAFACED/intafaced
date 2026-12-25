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
