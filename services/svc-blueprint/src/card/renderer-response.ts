import { z } from 'zod';

export const responseSchema = z.object({
  url: z.string().url(),
  bytes: z.number().int().positive(),
});
