import type { VenueFill, VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import { useResource, type Resource } from '../../../shared/resource';
import { marketCoin, tradingAccounts, useSession, venueApi } from './deps';

/** How far back the page reads the person's own fills of this coin: the panel shows the newest few, "All" the rest. */
export const ACTIVITY_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CoinAccount {
  wallets: number;
  positions: VenuePosition[];
  fills: VenueFill[];
}

/**
 * The person's own trading in this coin, as the venue records it for each of their wallets: open positions and fills.
 * One failed wallet fails the read, so a position is never left out without saying so.
 */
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
        const [positions, fills] = await Promise.all([venue.positions(owner, signal), venue.fills(owner, since, signal)]);
        return positions.ok && fills.ok ? { positions: positions.data.value, fills: fills.data.value } : null;
      }),
    );
    if (reads.some((read) => read === null)) return authoredRefusal('error', { key: 'loadFailed' });
    const mine = <T extends { symbol: string }>(rows: T[]) => rows.filter((row) => marketCoin(row.symbol) === asset);
    return {
      ok: true,
      data: {
        wallets: owners.length,
        positions: mine(reads.flatMap((read) => read?.positions ?? [])),
        fills: mine(reads.flatMap((read) => read?.fills ?? [])).sort((a, b) => Date.parse(b.filledAt) - Date.parse(a.filledAt)),
      },
    };
  }, `coin-account:${userId}:${asset}`);
  return userId ? resource : null;
}
