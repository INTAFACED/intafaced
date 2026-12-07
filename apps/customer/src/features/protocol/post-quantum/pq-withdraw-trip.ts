import { z } from 'zod';

/**
 * The round trip to the signing page for one withdrawal (J-wallet-27 #6): what was asked, the visit it belongs to, and how
 * many sends out the venue had listed then, so the one this makes is told apart. Only public values: kept in this tab's
 * sessionStorage until the page that comes back has used it, whatever the answer.
 */
const TRIP_KEY = 'intafaced.pq-withdraw-trip';
const tripSchema = z.object({
  visit: z.string().regex(/^[0-9a-f]{32}$/),
  userId: z.string(),
  account: z.string(),
  to: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  amount: z.string(),
  deadline: z.string(),
  before: z.number().int().nonnegative(),
});
type WithdrawTrip = z.infer<typeof tripSchema>;

export function readWithdrawTrip(): WithdrawTrip | null {
  try {
    const parsed = tripSchema.safeParse(JSON.parse(sessionStorage.getItem(TRIP_KEY) ?? 'null'));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export const keepWithdrawTrip = (trip: WithdrawTrip) => sessionStorage.setItem(TRIP_KEY, JSON.stringify(trip));
export const dropWithdrawTrip = () => sessionStorage.removeItem(TRIP_KEY);
