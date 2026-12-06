/**
 * What `features/session/session-restore.ts` keeps in this browser (never a service's answer), apart from its calls (moved by
 * tooling/codemod/hand-schemas/run.mjs).
 */
import { z } from 'zod';
import { sessionSchema } from '@intafaced/contracts/customer-session-session-restore';

export const channelMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('logout') }),
  z.object({ type: z.literal('session'), session: sessionSchema }),
  z.object({ type: z.literal('used'), at: z.number().finite() }),
]);
export const tabChoice = z.object({ userId: z.string().guid(), subAccountId: z.string().guid() }).strict();
