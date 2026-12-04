import { useMemo, useRef } from 'react';
import { useResource } from '../../../shared/resource';
import type { VenueMarket, VenueOrder } from '../../../features/trade/venue-api';
import { usePolled } from '../../../features/protocol/wallet/use-polled';
import { VENUE_POLL_MS } from '../../../features/trade/venue/poll';
import { useVenueApi } from '../../../features/trade/venue/VenueKit';

// The venue spot desk's read-backs of orders that left the venue's open orders, by client id (J-cex-spot-01 #8).

/**
 * The orders behind the venue's fills, and those this page placed, that have left the venue's open orders and not been
 * cancelled here, read back by client id: the ones the venue reads as filled are listed, Filled (J-cex-spot-01 #8). The
 * latest 20 are read.
 */
export function useFilledOrders(
  owner: string | null,
  placed: string[],
  open: VenueOrder[] | null,
  cancelled: Array<{ key: string; clientOrderId: string }>,
): VenueOrder[] {
  const venue = useVenueApi();
  const gone = open
    ? placed.filter((id) => !open.some((o) => o.venueClientOrderId === id) && !cancelled.some((c) => c.clientOrderId === id)).slice(-20)
    : [];
  const ids = gone.join(',');
  const read = useResource(async (signal) => {
    if (!owner || gone.length === 0) return { ok: true as const, data: [] as VenueOrder[] };
    const rows: VenueOrder[] = [];
    for (const id of gone) {
      const r = await venue.orderByClientId(owner, id, signal);
      if (r.ok && r.data.value?.status === 'filled') rows.push(r.data.value);
    }
    return { ok: true as const, data: rows };
  }, `filled:${owner}:${ids}`);
  return useMemo(() => (read.resource.status === 'ready' ? read.resource.data : []), [read.resource]);
}

/** An order the venue may still change: one read back as this is read again. */
const stillWorking = (o: VenueOrder) => o.status === 'pending' || o.status === 'open' || o.status === 'partially_filled';

/**
 * Of the orders read back, the finished spot ones, each once. The keys this tab holds are the account's, so the orders it
 * placed on the perp desk are read back too: they are not this desk's (#13538).
 */
export function finishedSpotOrders(read: readonly VenueOrder[], markets: readonly VenueMarket[]): VenueOrder[] {
  const spot = new Set(markets.filter((m) => m.kind === 'spot').map((m) => m.symbol));
  const done = new Map<string | null, VenueOrder>();
  for (const o of read) if (!stillWorking(o) && spot.has(o.symbol) && !done.has(o.venueClientOrderId)) done.set(o.venueClientOrderId, o);
  return [...done.values()];
}

/**
 * The orders this page cancelled, read back from the venue by their client ids, so they stay listed with their status.
 * Read just after the cancel, the venue's read side can still say open: an order is read again on the desk's poll until
 * the venue reads it done, then kept and not read again.
 */
export function useCancelledOrders(owner: string | null, cancelled: Array<{ key: string; clientOrderId: string }>): VenueOrder[] {
  const venue = useVenueApi();
  const done = useRef(new Map<string, VenueOrder>());
  const ids = cancelled.map((c) => c.clientOrderId).join(',');
  const read = usePolled(
    async (signal) => {
      if (!owner || cancelled.length === 0) return null;
      const rows: VenueOrder[] = [];
      for (const c of cancelled) {
        const at = `${owner}:${c.clientOrderId}`;
        const kept = done.current.get(at);
        if (kept) {
          rows.push(kept);
          continue;
        }
        const r = await venue.orderByClientId(owner, c.clientOrderId, signal);
        if (!r.ok || !r.data.value) continue;
        rows.push(r.data.value);
        if (!stillWorking(r.data.value)) done.current.set(at, r.data.value);
      }
      return { ok: true as const, data: rows };
    },
    `cancelled:${owner}:${ids}`,
    VENUE_POLL_MS,
  );
  return read.data ?? [];
}
