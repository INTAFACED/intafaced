import type { AccountAdapter, TransferRail } from '@intafaced/venue-contracts';

export type OmsRailsFn = (asset: string) => Promise<TransferRail[]>;

export function accountAdapterRails(adapter: AccountAdapter): OmsRailsFn {
  return async (asset) => adapter.transferRails(asset);
}
