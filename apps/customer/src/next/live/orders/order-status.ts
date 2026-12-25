/**
 * Whether an order at the exchange is still working or has reached a final state.
 * Backed by `VENUE_ORDER_FINAL` so `'pending'`, `'open'`, and `'partially_filled'` are never mistaken for final.
 */
import { isVenueOrderStatus, VENUE_ORDER_FINAL, type VenueOrderStatus } from '@intafaced/venue-contracts';

/** Still working at the exchange (`'open'`, `'partially_filled'`, or `'pending'`), so more of it may still fill. */
export const isVenueOrderWorking = (status: string): boolean => isVenueOrderStatus(status) && !VENUE_ORDER_FINAL[status];

/** Over at the exchange (`'filled'`, `'canceled'`, `'rejected'`, or `'expired'`): nothing more of it can fill. */
export const isVenueOrderFinal = (status: string): boolean => isVenueOrderStatus(status) && VENUE_ORDER_FINAL[status];

export { isVenueOrderStatus, type VenueOrderStatus };
