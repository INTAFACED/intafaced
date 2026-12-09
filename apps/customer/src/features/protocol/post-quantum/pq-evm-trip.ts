import { z } from 'zod';

/**
 * The round trip to the signing page for one move to the HyperEVM side, or one withdrawal from it (J-wallet-27 #9): what
 * was asked and the visit it belongs to; for a move, how many sends out the venue had listed and what the HyperEVM side
 * held then, so the move is told apart once both report it. Only public values: kept in this tab's sessionStorage until
 * the page that comes back has used it, whatever the answer. Its own key, so the venue withdrawal's trip never reads it.
 */
const TRIP_KEY = 'intafaced.pq-evm-trip';
const common = {
  visit: z.string().regex(/^[0-9a-f]{32}$/),
  userId: z.string(),
  account: z.string(),
  amount: z.string(),
  deadline: z.string(),
};
const tripSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('move'), ...common, before: z.number().int().nonnegative(), evmBefore: z.string() }),
  z.object({ kind: z.literal('withdraw'), ...common, to: z.string().regex(/^0x[0-9a-fA-F]{40}$/) }),
]);
export type EvmTrip = z.infer<typeof tripSchema>;

export function readEvmTrip(): EvmTrip | null {
  try {
    const parsed = tripSchema.safeParse(JSON.parse(sessionStorage.getItem(TRIP_KEY) ?? 'null'));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export const keepEvmTrip = (trip: EvmTrip) => sessionStorage.setItem(TRIP_KEY, JSON.stringify(trip));
export const dropEvmTrip = () => sessionStorage.removeItem(TRIP_KEY);
