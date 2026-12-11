import { z } from 'zod';

export function streamTokenAudience(audience: string): string {
  return `${audience}.stream`;
}

export const streamTokenSchema = z.object({
  token: z.string().min(20),
  expiresAt: z.string().datetime(),
  lifetimeSeconds: z.number().int().positive(),
});
export type StreamTokenReply = z.infer<typeof streamTokenSchema>;
