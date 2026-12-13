import type { Amount } from '@intafaced/ledger-client';
import type { OrderBook, Timeframe, OHLCV, Ticker, Market } from '@intafaced/exchange-contract';

export type VenueKind = 'internal' | 'external-cex' | 'external-dex' | 'amm' | 'otc';

export type VenueCapability = 'quote' | 'orderbook' | 'ohlcv' | 'ticker' | 'submit' | 'cancel' | 'stream';

export interface VenueHealth {
  readonly healthy: boolean;
  readonly latencyMs: number;
  readonly lastUpdate: Date;
  readonly reason?: string;
}

export interface QuoteRequest {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly amount: Amount;
}

export interface VenueQuote {
  readonly venueId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly amount: Amount;
  readonly price: Amount;
  readonly feeBps: number;
  readonly expiresAt: Date;
}

export interface SubmitRequest {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly amount: Amount;
  readonly limitPrice: Amount;
  readonly clientOrderId: string;
}

export interface VenueExecution {
  readonly venueId: string;
  readonly venueOrderId: string;
  readonly filledAmount: Amount;
  readonly averagePrice: Amount;
  readonly feeAmount: Amount;
  readonly feeAsset: string;
  readonly status: 'filled' | 'partial' | 'rejected';
  readonly executedAt: Date;
}

export interface LiquiditySource {
  readonly id: string;
  readonly kind: VenueKind;
  readonly capabilities: readonly VenueCapability[];

  health(): VenueHealth;
  markets(): Promise<Market[]>;
  quote(request: QuoteRequest): Promise<VenueQuote | null>;
  orderBook(symbol: string, limit?: number): Promise<OrderBook>;
  ticker?(symbol: string): Promise<Ticker>;
  ohlcv?(symbol: string, timeframe: Timeframe, since?: number, limit?: number): Promise<OHLCV[]>;
  submit(request: SubmitRequest): Promise<VenueExecution>;
  cancel?(venueOrderId: string, symbol: string): Promise<void>;
}

export function supports(source: LiquiditySource, capability: VenueCapability): boolean {
  return source.capabilities.includes(capability);
}

export function isRoutable(source: LiquiditySource, now: Date = new Date(), maxStalenessMs = 5_000): boolean {
  const health = source.health();
  if (!health.healthy) return false;
  return now.getTime() - health.lastUpdate.getTime() <= maxStalenessMs;
}
