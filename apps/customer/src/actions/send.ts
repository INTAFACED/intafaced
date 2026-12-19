import type { Send } from './review/host';
import { useVenueOrder } from './adapters/venue-order';

export function useSend(owner: string | null): Send {
  return useVenueOrder(owner);
}
