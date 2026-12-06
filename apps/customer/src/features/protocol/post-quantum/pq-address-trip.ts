import { z } from 'zod';

/**
 * The round trip to the signing page for one address: what was asked, and the visit it belongs to. Only public values:
 * kept in this tab's sessionStorage until the page that comes back has used it, whatever the answer.
 */
const TRIP_KEY = 'intafaced.pq-address-trip';
const tripSchema = z.object({
  visit: z.string().regex(/^[0-9a-f]{32}$/),
  userId: z.string(),
  account: z.string(),
  action: z.enum(['add', 'cancel']),
  to: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  deadline: z.string(),
});
type AddressTrip = z.infer<typeof tripSchema>;

export function readAddressTrip(): AddressTrip | null {
  try {
    const parsed = tripSchema.safeParse(JSON.parse(sessionStorage.getItem(TRIP_KEY) ?? 'null'));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
export const keepAddressTrip = (trip: AddressTrip) => sessionStorage.setItem(TRIP_KEY, JSON.stringify(trip));
export const dropAddressTrip = () => sessionStorage.removeItem(TRIP_KEY);
