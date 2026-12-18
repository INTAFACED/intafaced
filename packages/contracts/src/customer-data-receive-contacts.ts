import { z } from 'zod';

export const receiveContactListSchema = z.object({
  contacts: z.array(z.object({ id: z.string().guid(), channel: z.enum(['email', 'phone']), target: z.string(), verified: z.boolean() })),
  max: z.number().int().positive().nullable(),
});
