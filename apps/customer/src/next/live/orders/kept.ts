import { z } from 'zod';

/** What the browser keeps about something sent and not yet answered. No service sends these: they are ours alone. */

/**
 * One thing that may have gone out, and what the exchange shows when it did: an order under this id, these orders gone, a
 * stop at this price. `key` is the name our service knows it by.
 */
const proofSchema = z.union([
  z.object({ by: z.literal('order'), id: z.string(), key: z.string() }),
  z.object({ by: z.literal('gone'), ids: z.array(z.string()), key: z.string() }),
  z.object({ by: z.literal('trigger'), id: z.string(), price: z.string(), key: z.string() }),
  z.object({ by: z.literal('answer'), key: z.string() }),
]);
export type Proof = z.infer<typeof proofSchema>;
/** A stop or a target that was asked for and not answered: it isn't protection yet. */
const askedSchema = z.object({ kind: z.enum(['stop', 'target']), trigger: z.string(), covers: z.string(), id: z.string() });
export type Asked = z.infer<typeof askedSchema>;
export const heldSchema = z.object({
  review: z.string(),
  market: z.string(),
  since: z.number(),
  words: z.string(),
  sent: z.array(proofSchema),
  asked: z.array(askedSchema),
});
export type Held = z.infer<typeof heldSchema>;
export const toldSchema = z.object({ market: z.string(), at: z.number(), words: z.string(), reached: z.boolean() });
/** What became of something that had no answer. */
export type Told = z.infer<typeof toldSchema>;
