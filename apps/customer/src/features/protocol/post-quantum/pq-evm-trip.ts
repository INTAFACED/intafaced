import { z } from 'zod';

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
