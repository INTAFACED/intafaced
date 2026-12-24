import { z } from 'zod';

const address = z.string().regex(/^0x[0-9a-f]{40}$/);
const privateKey = z.string().regex(/^0x[0-9a-f]{64}$/);
const lane = z.string().regex(/^(?:[1-9]\d*(?:\.[1-9]\d*)*)?$/);

export const heldSchema = z.object({
  address,
  privateKey,
  nextTicket: z.number().int().positive().default(1),
  pendingOrder: z
    .object({ key: z.string(), intent: z.record(z.string(), z.unknown()) })
    .nullable()
    .default(null),
  lane: lane.default(''),
  session: z.string().min(1).optional(),
});

export const keptSchema = z.object({ address, privateKey, session: z.string().min(1) });

export const lanesGivenSchema = z.object({ address, given: z.number().int().nonnegative() });

const hex = (bytes: number) => z.string().regex(new RegExp(`^[0-9a-f]{${bytes * 2}}$`));
export const keyAskSchema = z.object({ type: z.literal('ask'), ask: hex(16), userId: z.string().min(1), address, proof: hex(32) });
export const keyGiveSchema = z.object({ type: z.literal('give'), ask: hex(16), iv: hex(12), sealed: z.string().regex(/^[0-9a-f]+$/) });
export const keyGivenSchema = z.object({ privateKey, lane });

export const uncertainOrderSchema = z.object({ key: z.string().min(1), owner: address });
