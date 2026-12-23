import type { ApiResult } from '../../../../shared/api';
import { useResource, type Resource } from '../../../../shared/resource';
import { useLiveListing } from '../../venue/live-listing';
import { useVenueApi, type VenueAccount } from '../../venue/VenueKit';
import type { VenueApi } from '../../venue-api';
import { accountKey, inTime, NOT_KNOWN, readLasts, type AccountLasts, type AccountRead, type OrderAsked } from './account-lasts-read';

async function lastsOf(
  venue: Pick<VenueApi, 'accountSummary' | 'candles'>,
  owner: string,
  read: AccountRead,
  order: OrderAsked,
  signal: AbortSignal,
): Promise<ApiResult<AccountLasts>> {
  const available = venue
    .accountSummary(owner, signal)
    .then((summary) => (summary.ok && summary.data.value.crossAvailable?.known ? summary.data.value.crossAvailable.value : null));
  return readLasts(venue, owner, read, available, order, signal);
}

/**
 * How long the account would have lasted in the past, now and with this order. It fails when that can't be known or takes too long.
 */
export function useAccountLasts(
  owner: string,
  account: Pick<VenueAccount, 'positions' | 'openOrders'>,
  order: OrderAsked,
): Resource<AccountLasts> {
  const venue = useVenueApi();
  const positions = account.positions.data?.value;
  const openOrders = account.openOrders.data?.value;
  const listed = useLiveListing();
  const markets = listed.listing;
  const read = positions && openOrders && markets ? { positions, openOrders, markets } : null;
  const { intent, amount, terms } = order;
  const asked = [intent.symbol, intent.side, amount, intent.reduceOnly, terms.marginMode, terms.leverageBps];
  const { resource } = useResource<AccountLasts>(
    (signal) => (read ? inTime(signal, (late) => lastsOf(venue, owner, read, order, late)) : Promise.resolve(NOT_KNOWN)),
    read ? `account-lasts:${accountKey(owner, read)}:${JSON.stringify(asked)}` : 'account-lasts:off',
  );
  return read ? resource : { status: 'loading' };
}
