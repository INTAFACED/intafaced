import type { AccountAdapter, VenueBalance } from '@intafaced/venue-contracts';

export type OmsBalancesFn = () => Promise<VenueBalance[]>;

export function accountAdapterBalances(adapter: AccountAdapter): OmsBalancesFn {
  return async () => adapter.balances();
}
