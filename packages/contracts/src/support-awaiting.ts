import { z } from 'zod';

export const supportAwaitingMineSchema = z
  .object({
    count: z.number().int().nonnegative(),
    longestWaiting: z.object({ ticketId: z.string().guid(), since: z.string().datetime() }).strict().nullable(),
  })
  .strict()
  .refine((v) => (v.count === 0) === (v.longestWaiting === null), {
    message: 'support.awaiting: a count above zero names its longest-waiting request, and zero names none',
  });
export type SupportAwaitingMine = z.infer<typeof supportAwaitingMineSchema>;
