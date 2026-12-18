import { useMemo, useRef } from 'react';
import { useResource } from '../../../../shared/resource';
import type { VenueMarket, VenueOrder } from '../../venue-api';
import { usePolled } from '../../../protocol';
import { VENUE_POLL_MS } from '../../venue/poll';
import { useVenueApi } from '../../venue/VenueKit';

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

const stillWorking = (o: VenueOrder) => o.status === 'pending' || o.status === 'open' || o.status === 'partially_filled';

export function finishedSpotOrders(read: readonly VenueOrder[], markets: readonly VenueMarket[]): VenueOrder[] {
  const spot = new Set(markets.filter((m) => m.kind === 'spot').map((m) => m.symbol));
  const done = new Map<string | null, VenueOrder>();
  for (const o of read) if (!stillWorking(o) && spot.has(o.symbol) && !done.has(o.venueClientOrderId)) done.set(o.venueClientOrderId, o);
  return [...done.values()];
}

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
