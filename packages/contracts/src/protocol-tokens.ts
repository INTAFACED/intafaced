import { z } from 'zod';

export const TOKENS_READ_TOO_LARGE = 'protocol.tokens_read_too_large' as const;

export const TOKEN_UNSUPPORTED = 'protocol.token_unsupported' as const;

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

export const tokenBasicsSchema = z
  .object({ address, name: z.string(), symbol: z.string(), decimals: z.number().int().min(0).max(36) })
  .strict();
export type TokenBasics = z.infer<typeof tokenBasicsSchema>;
