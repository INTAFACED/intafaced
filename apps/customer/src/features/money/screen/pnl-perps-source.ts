import { useMemo } from 'react';
import { useResource } from '../../../shared/resource';
import { useTradingAddress, useVenueApi } from '../../trade';
import { PERP_WINDOW_DAYS, perpBook, type PerpBook } from './pnl-perps';

export type PerpRead =
  { status: 'none' } | { status: 'loading' } | { status: 'failed'; message: string } | { status: 'ready'; data: PerpBook; asOf: string };

const DAY_MS = 86_400_000;
export function useVenuePerps(): PerpRead {
  const owner = useTradingAddress();
  const venue = useVenueApi();
  const since = useMemo(() => new Date(Date.now() - PERP_WINDOW_DAYS * DAY_MS).toISOString(), []);
  const { resource } = useResource<{ book: PerpBook; asOf: string } | null>(
    async (signal) => {
      if (!owner) return { ok: true, data: null };
      const [positions, fills, markets] = await Promise.all([
        venue.positions(owner, signal),
        venue.fills(owner, since, signal),
        venue.markets(signal),
      ]);
      if (!positions.ok) return positions;
      if (!fills.ok) return fills;
      const perps = new Set(markets.ok ? markets.data.value.filter((m) => m.kind === 'perpetual').map((m) => m.symbol) : []);
      for (const p of positions.data.value) perps.add(p.symbol);
      return { ok: true, data: { book: perpBook(positions.data.value, fills.data.value, perps), asOf: positions.data.asOf } };
    },
    `pnl-perps:${owner ?? ''}`,
  );
  if (!owner) return { status: 'none' };
  if (resource.status === 'loading') return { status: 'loading' };
  if (resource.status === 'failed') return { status: 'failed', message: resource.failure.message };
  return resource.data === null ? { status: 'none' } : { status: 'ready', data: resource.data.book, asOf: resource.data.asOf };
}
