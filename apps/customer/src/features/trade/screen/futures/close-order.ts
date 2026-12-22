import { keys, partOf, type OrderIntent, type VenueApi, type VenueBestPrices, type VenueMarket, type VenuePosition } from '../../venue-api';
import { closeMarketPrice, closeWorstPrice } from './close-prices';

const BEST_PRICES_MAX_MS = 3_000;

export type BestNow = { readonly value: VenueBestPrices } | null;

interface CloseOf {
  readonly position: VenuePosition;
  readonly market: VenueMarket;
}

const takesMarket = (market: VenueMarket) => market.orderTypes.includes('market');

export async function bestPricesNow(venue: Pick<VenueApi, 'bestPrices'>, market: VenueMarket): Promise<BestNow> {
  if (!takesMarket(market)) return null;
  const best = await venue.bestPrices(market.symbol, AbortSignal.timeout(BEST_PRICES_MAX_MS)).catch(() => null);
  return best?.ok ? best.data : null;
}

export function closePrice({ position, market }: CloseOf, best: BestNow, closeSlippageBps: number | null): string {
  return takesMarket(market)
    ? closeMarketPrice(position, market.tickSize, best, closeSlippageBps)
    : closeWorstPrice(position, market.tickSize, closeSlippageBps);
}

export const closeAmount = ({ position, market }: CloseOf, part: number): string =>
  part === 100 ? position.size : partOf(position.size, part, market.lotSize);

export type CloseOrder = Extract<OrderIntent, { kind: 'place_order' }>;

export function closeOrder({
  owner,
  position,
  market,
  part,
  id,
  price,
}: CloseOf & { readonly owner: string; readonly part: number; readonly id: string; readonly price: string }): CloseOrder {
  return {
    kind: 'place_order',
    symbol: position.symbol,
    side: position.side === 'long' ? 'sell' : 'buy',
    type: takesMarket(market) ? 'market' : 'limit',
    amount: closeAmount({ position, market }, part),
    price,
    timeInForce: 'IOC',
    reduceOnly: true,
    clientOrderKey: keys.close(owner, position.symbol, id),
    builderFee: null,
  };
}
