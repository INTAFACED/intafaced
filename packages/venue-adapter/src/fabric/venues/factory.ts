import type { Amount } from '@intafaced/ledger-client/money';
import {
  midFromSnapshot,
  parseUnifiedSymbol,
  type AccountAdapter,
  type MarketDataAdapter,
  type VenueBookSnapshot,
  type VenueCredentials,
} from '@intafaced/venue-contracts';
import { BinanceSpotAccount, type BinanceSpotAccountOptions } from './binance-spot-account.js';
import { BinanceSpotMarketData, BinanceSpotTrade } from './binance-spot.js';
import type { BinanceSpotTradeOptions } from './binance-spot-trade.js';
import { BybitSpotAccount, type BybitSpotAccountOptions } from './bybit-spot-account.js';
import { BybitSpotMarketData, BybitSpotTrade } from './bybit-spot.js';
import type { BybitSpotTradeOptions } from './bybit-spot-trade.js';
import { OkxSpotAccount, type OkxSpotAccountOptions } from './okx-spot-account.js';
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

export type VenueAccountAdapter = BinanceSpotAccount | BybitSpotAccount | OkxSpotAccount;
export type VenueAccountAdapterOptions = BinanceSpotAccountOptions & BybitSpotAccountOptions & OkxSpotAccountOptions;

export function createVenueAccountAdapter(
  venueId: string,
  credentials: VenueCredentials | null = null,
  options?: VenueAccountAdapterOptions,
): AccountAdapter | null {
  const id = venueId.trim().toLowerCase();
  if (!id || id === 'off' || id === 'none' || id === 'false') return null;
  if (id === 'binance-spot') return new BinanceSpotAccount(credentials, options);
  if (id === 'bybit-spot') return new BybitSpotAccount(credentials, options);
  if (id === 'okx-spot') return new OkxSpotAccount(credentials, options);
  return null;
}

export function publicVenueBookMid(venueId: string, symbol: string, snapshot: VenueBookSnapshot | null | undefined): Amount | null {
  if (createVenueMarketDataAdapter(venueId) === null) return null;
  if (parseUnifiedSymbol(symbol) === null) return null;
  if (!snapshot) return null;
  const id = venueId.trim().toLowerCase();
  if (snapshot.venueId !== id || snapshot.symbol !== symbol) return null;
  return midFromSnapshot(snapshot);
}
