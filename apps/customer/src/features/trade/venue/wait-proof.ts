import { z } from 'zod';
import type { WaitTry } from '../../notifications/plain';
import { proofSchema } from './unanswered';

/** What it takes to find out later what became of an order that waited, kept with its try. `name` is the order that left. */
const waitProofSchema = z.object({ owner: z.string(), name: z.string(), proof: proofSchema });
export type WaitProof = Readonly<z.infer<typeof waitProofSchema>>;

/** Null: nothing at the exchange can tell, because our own engine was asked to keep it. */
export const waitProofOf = ({ proof }: WaitTry): WaitProof | null => waitProofSchema.safeParse(proof).data ?? null;
