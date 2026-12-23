import { draftId, keys, type OrderIntent, type VenueApi, type VenueMarket, type VenuePosition } from '../../venue-api';
import { closeMarketPrice, closeWorstPrice } from './close-prices';

const BEST_PRICES_MAX_MS = 3_000;

/** The reduce-only order that closes this much of a position now, at the market where the venue has market orders. */
export async function closeOrder(
  venue: Pick<VenueApi, 'bestPrices'>,
  {
    owner,
    position,
    market,
    amount,
    closeSlippageBps,
  }: {
    owner: string;
    position: VenuePosition;
    market: VenueMarket;
    amount: string;
    closeSlippageBps: number | null;
  },
): Promise<OrderIntent> {
  const type = market.orderTypes.includes('market') ? 'market' : 'limit';
  const best =
    type === 'market' ? await venue.bestPrices(position.symbol, AbortSignal.timeout(BEST_PRICES_MAX_MS)).catch(() => null) : null;
  return {
    kind: 'place_order',
    symbol: position.symbol,
    side: position.side === 'long' ? 'sell' : 'buy',
    type,
    amount,
    price:
      type === 'market'
        ? closeMarketPrice(position, market.tickSize, best?.ok ? best.data : null, closeSlippageBps)
        : closeWorstPrice(position, market.tickSize, closeSlippageBps),
    timeInForce: 'IOC',
    reduceOnly: true,
    clientOrderKey: keys.close(owner, position.symbol, draftId()),
    builderFee: null,
  };
}
