import { useMemo } from 'react';
import type { VenueFill, VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { tradingAccounts } from '../../home';
import { useSession } from '../../session';
import { useTradingAddress, venueApi } from '../../trade';
import { PERP_WINDOW_DAYS, perpBook, type PerpBook } from './pnl-perps';

export type PerpRead =
  { status: 'none' } | { status: 'loading' } | { status: 'failed'; message: string } | { status: 'ready'; data: PerpBook; asOf: string };

const DAY_MS = 86_400_000;

type Api = ReturnType<typeof useSession>['api'];

/** The accounts whose perpetuals count, the same ones as on Home: the wallet in use, else every trading account the person has saved. */
async function perpAccounts(api: Api, inUse: string | null, signal: AbortSignal): Promise<ApiResult<string[]>> {
  if (inUse) return { ok: true, data: [inUse] };
  const saved = await tradingAccounts(api, signal);
  if (!saved.ok) return saved;
  const { owners, ownUnread } = saved.data;
  return owners.length === 0 && ownUnread ? authoredRefusal('error', { key: 'loadFailed' }) : { ok: true, data: owners };
}

export async function readPerps(api: Api, inUse: string | null, since: string, signal: AbortSignal) {
  if (inUse) await new Promise((r) => setTimeout(r, 2_000)); // exam
  const accounts = await perpAccounts(api, inUse, signal);
  if (!accounts.ok) return accounts;
  if (accounts.data.length === 0) return { ok: true as const, data: null };
  const venue = venueApi(api);
  const [markets, reads] = await Promise.all([
    venue.markets(signal),
    Promise.all(accounts.data.map((owner) => Promise.all([venue.positions(owner, signal), venue.fills(owner, since, signal)]))),
  ]);
  const positions: VenuePosition[] = [];
  const fills: VenueFill[] = [];
  let asOf = '';
  for (const [held, traded] of reads) {
    if (!held.ok) return held;
    if (!traded.ok) return traded;
    positions.push(...held.data.value);
    fills.push(...traded.data.value);
    if (asOf === '' || held.data.asOf < asOf) asOf = held.data.asOf;
  }
  const perps = new Set(markets.ok ? markets.data.value.filter((m) => m.kind === 'perpetual').map((m) => m.symbol) : []);
  for (const p of positions) perps.add(p.symbol);
  // Without the venue's list, a trade in a market with no open position can't be told apart from a coin trade.
  if (!markets.ok && fills.some((fill) => !perps.has(fill.symbol))) return markets;
  return { ok: true as const, data: { book: perpBook(positions, fills, perps), asOf } };
}

export function useVenuePerps(): PerpRead {
  const owner = useTradingAddress();
  const { api, userId } = useSession();
  const since = useMemo(() => new Date(Date.now() - PERP_WINDOW_DAYS * DAY_MS).toISOString(), []);
  const { resource } = useResource<{ book: PerpBook; asOf: string } | null>(
    async (signal) => (owner || userId ? readPerps(api, owner, since, signal) : { ok: true, data: null }),
    `pnl-perps:${userId}:${owner ?? ''}`,
  );
  if (!owner && !userId) return { status: 'none' };
  if (resource.status === 'loading') return { status: 'loading' };
  if (resource.status === 'failed') return { status: 'failed', message: resource.failure.message };
  return resource.data === null ? { status: 'none' } : { status: 'ready', data: resource.data.book, asOf: resource.data.asOf };
}

export type FundingRead =
  | { status: 'none' }
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; payments: readonly { amount: string; asset: string }[] };

export function useVenueFunding(): FundingRead {
  const owner = useTradingAddress();
  const { api, userId } = useSession();
  const since = useMemo(() => new Date(Date.now() - PERP_WINDOW_DAYS * DAY_MS).toISOString(), []);
  const { resource } = useResource(
    async (signal) => {
      if (!owner && !userId) return { ok: true as const, data: null };
      const accounts = await perpAccounts(api, owner, signal);
      if (!accounts.ok) return accounts;
      if (accounts.data.length === 0) return { ok: true as const, data: null };
      const venue = venueApi(api);
      const reads = await Promise.all(accounts.data.map((address) => venue.fundingPayments(address, since, signal)));
      const payments: { amount: string; asset: string }[] = [];
      for (const read of reads) {
        if (!read.ok) return read;
        payments.push(...read.data.value);
      }
      return { ok: true as const, data: payments };
    },
    `pnl-funding:${userId}:${owner ?? ''}`,
  );
  if (!owner && !userId) return { status: 'none' };
  if (resource.status === 'loading') return { status: 'loading' };
  if (resource.status === 'failed') return { status: 'failed' };
  return resource.data === null ? { status: 'none' } : { status: 'ready', payments: resource.data };
}
