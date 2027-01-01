import { reloadVenueReads } from '../../../features/trade/venue/shared-read';
import type { Spread, Plug } from '../../plug';
import { own, whose } from '../account';
import { api, owner } from '../services';
import { live } from '../store';

const readKey = (one: string) => `next-spreads:${one}`;
const read = own<readonly Spread[]>(
  readKey,
  async (_venue, one, signal) => {
    const { TRADE_SPREAD_LIST } = await import('@intafaced/contracts/trade-spread-procedures');
    const result = await api.read().call(TRADE_SPREAD_LIST, { owner: one }, { signal });
    return result.ok
      ? { ok: true, data: { value: result.data.orders.filter((row) => row.owner === one), asOf: result.data.asOf } }
      : result;
  },
  5000,
  15000,
);
export const spreads: NonNullable<Plug['spreads']> = {
  orders: live(whose, read),
  async change(row, action) {
    const { TRADE_SPREAD_CHANGE } = await import('@intafaced/contracts/trade-spread-procedures');
    const one = owner.read().address;
    if (!one || row.owner !== one) return false;
    const result = await api.read().call(TRADE_SPREAD_CHANGE, { owner: one, id: row.id, action });
    reloadVenueReads(readKey(one));
    return result.ok;
  },
};
