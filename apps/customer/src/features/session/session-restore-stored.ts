import { z } from 'zod';
import { sessionSchema } from '@intafaced/contracts/customer-session-session-restore';

export const channelMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('logout') }),
  z.object({ type: z.literal('session'), session: sessionSchema }),
  z.object({ type: z.literal('used'), at: z.number().finite() }),
]);
export const tabChoice = z.object({ userId: z.string().guid(), subAccountId: z.string().guid() }).strict();
