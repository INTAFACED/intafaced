import type { AccountAdapter, VenuePosition } from '@intafaced/venue-contracts';

export type OmsPositionsFn = (symbol?: string) => Promise<VenuePosition[]>;

export function accountAdapterPositions(adapter: AccountAdapter): OmsPositionsFn {
  return async (symbol) => {
    const rows = await adapter.positions();
    if (!symbol) return rows;
    return rows.filter((row) => row.symbol === symbol);
  };
}
