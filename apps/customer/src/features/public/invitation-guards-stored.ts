import { z } from 'zod';
import { invitationInstant } from '@intafaced/contracts/customer-public-invitation-guards';

const uuid = z.string().guid();
export const recordSchema = z
  .object({ owner: uuid, kind: z.literal('invitation-accept'), localRef: uuid, createdAt: invitationInstant })
  .strict();
