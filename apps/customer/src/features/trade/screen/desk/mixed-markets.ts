import type { VenueMarket } from '../../venue-api';
import type { DeskParts } from '../futures/desk-parts';

export const mixedMarkets = (parts: Pick<DeskParts, 'kind' | 'perps' | 'listing'>): readonly VenueMarket[] => [
  ...parts.perps,
  ...parts.listing.filter((one) => one.kind !== parts.kind && (one.kind === 'spot' || one.kind === 'perpetual')),
];

export const mixedMarketNamed = (parts: Pick<DeskParts, 'kind' | 'perps' | 'listing' | 'market'>, symbol: string): VenueMarket =>
  mixedMarkets(parts).find((one) => one.symbol === symbol) ?? parts.market;
