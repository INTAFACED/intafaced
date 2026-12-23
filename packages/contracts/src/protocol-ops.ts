import { z } from 'zod';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const chainId = z.number().int().positive();
const symbol = z.string().min(1).max(64);

export const protocolOpsHiddenOutputSchema = z
  .object({
    asOf: z.string().datetime(),
    pools: z.array(z.object({ chainId, poolAddress: address }).strict()),
    markets: z.array(z.object({ symbol }).strict()),
  })
  .strict();
export type ProtocolOpsHiddenOutput = z.infer<typeof protocolOpsHiddenOutputSchema>;
