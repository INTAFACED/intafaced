import type { MarketDataAdapter, VenueCredentials } from '@intafaced/venue-contracts';
import { BinanceSpotMarketData, BinanceSpotTrade } from './binance-spot.js';
import type { BinanceSpotTradeOptions } from './binance-spot-trade.js';
import { BybitSpotMarketData, BybitSpotTrade } from './bybit-spot.js';
import type { BybitSpotTradeOptions } from './bybit-spot-trade.js';
import { OkxSpotMarketData, OkxSpotTrade, type OkxSpotTradeOptions } from './okx-spot.js';

export const PUBLIC_MARKET_DATA_VENUE_IDS = ['binance-spot', 'bybit-spot', 'okx-spot'] as const;
export type PublicMarketDataVenueId = (typeof PUBLIC_MARKET_DATA_VENUE_IDS)[number];

export type VenueMarketDataOptions = ConstructorParameters<typeof BinanceSpotMarketData>[0] &
  ConstructorParameters<typeof BybitSpotMarketData>[0] &
  ConstructorParameters<typeof OkxSpotMarketData>[0];

export function createVenueMarketDataAdapter(venueId: string, options?: VenueMarketDataOptions): MarketDataAdapter | null {
  const id = venueId.trim().toLowerCase();
  if (!id || id === 'off' || id === 'none' || id === 'false') return null;
  if (id === 'binance-spot') return new BinanceSpotMarketData(options);
  if (id === 'bybit-spot') return new BybitSpotMarketData(options);
  if (id === 'okx-spot') return new OkxSpotMarketData(options);
  return null;
}

export type VenueTradeAdapter = BinanceSpotTrade | BybitSpotTrade | OkxSpotTrade;
export type VenueTradeAdapterOptions = BinanceSpotTradeOptions & BybitSpotTradeOptions & OkxSpotTradeOptions;

export function createVenueTradeAdapter(
  venueId: string,
  credentials: VenueCredentials | null = null,
  options?: VenueTradeAdapterOptions,
): VenueTradeAdapter | null {
  const id = venueId.trim().toLowerCase();
  if (!id || id === 'off' || id === 'none' || id === 'false') return null;
  if (id === 'binance-spot') return new BinanceSpotTrade(credentials, options);
  if (id === 'bybit-spot') return new BybitSpotTrade(credentials, options);
  if (id === 'okx-spot') return new OkxSpotTrade(credentials, options);
  return null;
}
