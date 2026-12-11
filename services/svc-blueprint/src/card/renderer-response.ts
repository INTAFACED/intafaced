import { z } from 'zod';

/**
 * What the card renderer answers (`HttpCardRenderer`).
 */
export const responseSchema = z.object({
  url: z.string().url(),
  /** Bytes written. Required: a renderer that reports 0 has not rendered anything. */
  bytes: z.number().int().positive(),
});
