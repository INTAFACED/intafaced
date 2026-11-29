/**
 * What `features/public/invitation-guards.ts` keeps in this browser (never a service's answer), apart from its calls (moved by
 * tooling/codemod/hand-schemas/run.mjs).
 */
import { z } from 'zod';
import { invitationInstant } from '@intafaced/contracts/customer-public-invitation-guards';

export const uuid = z.string().guid();
export const recordSchema = z
  .object({ owner: uuid, kind: z.literal('invitation-accept'), localRef: uuid, createdAt: invitationInstant })
  .strict();
