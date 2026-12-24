import { z } from 'zod';

export const supportMulePolicySchema = z.discriminatedUnion('published', [
  z.object({ published: z.literal(true), text: z.string().min(1) }),
  z.object({ published: z.literal(false) }),
]);
