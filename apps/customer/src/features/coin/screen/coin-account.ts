import type { VenueBalance, VenueFill, VenueOrder, VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import { useResource, type Resource } from '../../../shared/resource';
import type { VenueHeld } from './coin-math';
import { add, dec, marketCoin, str, tradingAccounts, useSession, venueApi } from './deps';

const ACTIVITY_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CoinAccount {
  wallets: number;
  positions: VenuePosition[];
  orders: VenueOrder[] | null;
  fills: VenueFill[];
  held: VenueHeld | null;
}

function heldOf(asset: string, balances: VenueBalance[]): VenueHeld | null {
  const rows = balances.filter((row) => row.asset === asset);
  if (rows.length === 0) return null;
  const sum = (pick: (row: VenueBalance) => string) => str(rows.reduce((acc, row) => add(acc, dec(pick(row)) ?? 0n), 0n));
  return { total: sum((row) => row.total), free: sum((row) => row.free) };
}

export function useCoinAccount(asset: string): Resource<CoinAccount> | null {
  const { api, userId } = useSession();
  const { resource } = useResource(async (signal): Promise<ApiResult<CoinAccount>> => {
    if (!userId) return authoredRefusal('aborted', { key: 'beforeDispatch' });
    const accounts = await tradingAccounts(api, signal);
    if (!accounts.ok) return accounts;
    const { owners, ownUnread } = accounts.data;
    if (owners.length === 0 && ownUnread) return authoredRefusal('error', { key: 'loadFailed' });
    const venue = venueApi(api);
    const since = new Date(Date.now() - ACTIVITY_DAYS * DAY_MS).toISOString();
    const reads = await Promise.all(
      owners.map(async (owner) => {
        const [positions, fills, balances, orders] = await Promise.all([
          venue.positions(owner, signal),
          venue.fills(owner, since, signal),
          venue.balances(owner, signal),
          venue.openOrders(owner, signal),
        ]);
        return positions.ok && fills.ok && balances.ok
          ? {
              positions: positions.data.value,
              fills: fills.data.value,
              balances: balances.data.value,
              orders: orders.ok ? orders.data.value : null,
            }
          : null;
      }),
    );
    if (reads.some((read) => read === null)) return authoredRefusal('error', { key: 'loadFailed' });
    const mine = <T extends { symbol: string }>(rows: T[]) => rows.filter((row) => marketCoin(row.symbol) === asset);
    return {
      ok: true,
      data: {
        wallets: owners.length,
        positions: mine(reads.flatMap((read) => read?.positions ?? [])),
        orders: reads.every((read) => read?.orders) ? mine(reads.flatMap((read) => read?.orders ?? [])) : null,
        fills: mine(reads.flatMap((read) => read?.fills ?? [])).sort((a, b) => Date.parse(b.filledAt) - Date.parse(a.filledAt)),
        held: heldOf(
          asset,
          reads.flatMap((read) => read?.balances ?? []),
        ),
      },
    };
  }, `coin-account:${userId}:${asset}`);
  return userId ? resource : null;
}
