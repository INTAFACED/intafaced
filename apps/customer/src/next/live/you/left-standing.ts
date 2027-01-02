/** What a freeze left at the exchange, as our trading service sees it there. */
import { coinName } from '@intafaced/contracts/coin-name';
import { VENUE_FREEZE_LEFT } from '@intafaced/contracts/trade-venue-freeze-procedures';
import type { ApiClient } from '../../../shared/api';
import type { LeftStanding } from '../../plug/person';

export async function leftStanding(api: ApiClient): Promise<LeftStanding> {
  const answer = await api.call(VENUE_FREEZE_LEFT, {});
  if (!answer.ok) throw new Error('What a freeze left at the exchange can’t be read right now.');
  const { stops, orders, keeps, unread } = answer.data;
  return {
    stops: stops.map(({ id, symbol, holds, size, price }) => ({ id, coin: coinName(symbol), holds, size, price })),
    orders: orders.map((one, i) => ({
      id: one.venueOrderId ?? one.venueClientOrderId ?? `${one.symbol} ${i}`,
      coin: coinName(one.symbol),
      side: one.side,
      size: one.size,
      price: one.price,
      stopCannotFollow: one.stopCannotFollow,
    })),
    keeps: keeps.map(({ id, symbol, size, price }) => ({ id, market: symbol, coin: coinName(symbol), size, price })),
    unread: unread.length > 0,
  };
}
