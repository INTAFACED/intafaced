import type { VenueMarket } from './market.js';
import type { VenueBookDelta, VenueBookSnapshot } from './book.js';
import type { BorrowRate, FundingRate, VenueTrade } from './rates.js';
import type { TransferRail, VenueBalance, VenueOrder, VenueOrderType, VenuePosition } from './account.js';
import type { RestLatencyGrade, WsLatencyGrade } from './latency.js';
import { VenueCredentialScopeError, VenueCredentialsMissingError } from './errors.js';
import type { Amount } from '@intafaced/ledger-client/money';

export interface VenueDescriptor {
  readonly id: string;
  readonly displayName: string;
  readonly kind: 'internal' | 'external-cex' | 'external-dex' | 'amm' | 'otc' | 'fx-bridge';
  readonly sequencedDepth: boolean;
}

export interface BookSubscription {
  readonly deltas: AsyncIterable<VenueBookDelta>;
  close(): Promise<void>;
}

export interface MarketDataAdapter {
  readonly venue: VenueDescriptor;

  markets(): Promise<VenueMarket[]>;

  snapshotBook(symbol: string, limit?: number): Promise<VenueBookSnapshot>;

  streamBook(symbol: string): Promise<BookSubscription>;

  streamTrades?(symbol: string): Promise<{ trades: AsyncIterable<VenueTrade>; close(): Promise<void> }>;

  fundingRate?(symbol: string): Promise<FundingRate>;
  borrowRate?(asset: string): Promise<BorrowRate>;

  latencyGrade?(now?: Date): RestLatencyGrade;

  streamLatencyGrade?(now?: Date): WsLatencyGrade;
}

export interface ClosedOrderWindow {
  readonly startTimeMs: number;
  readonly endTimeMs: number;
  readonly orderId?: string | null;
}

export interface PlaceOrderRequest {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly type: VenueOrderType;
  readonly amount: Amount;
  readonly price?: Amount;
  readonly clientOrderId: string;
  readonly postOnly?: boolean;
  readonly reduceOnly?: boolean;
  readonly timeInForce?: 'GTC' | 'IOC' | 'FOK';
}

export interface TradeAdapter {
  readonly venue: VenueDescriptor;
  placeOrder(request: PlaceOrderRequest): Promise<VenueOrder>;
  cancelOrder(symbol: string, clientOrderId: string): Promise<VenueOrder>;
  fetchOrder(symbol: string, clientOrderId: string): Promise<VenueOrder>;
  /**
   * External: A closed spot order, which some venues drop from the realtime list.
   * Absent on venues whose `fetchOrder` already returns closed orders.
   * `null` is a confirmed miss. Any other failure throws.
   * `window` is the claim interval a history search must cover before a miss
   * is real. Binance uses it for allOrders and myTrades. Bybit passes it as
   * startTime/endTime on order history, which otherwise returns only 7 days.
   */
  fetchClosedOrder?(symbol: string, clientOrderId: string, window?: ClosedOrderWindow): Promise<VenueOrder | null>;
  openOrders(symbol?: string): Promise<VenueOrder[]>;
}

export interface AccountAdapter {
  readonly venue: VenueDescriptor;
  balances(): Promise<VenueBalance[]>;
  positions(): Promise<VenuePosition[]>;
  transferRails(asset: string): Promise<TransferRail[]>;
}

export type VenueScope = 'read' | 'trade';

export interface VenueCredentials {
  readonly venueId: string;
  readonly apiKey: string;
  readonly apiSecret: string;
  readonly passphrase?: string;
  readonly scopes: readonly string[];
}

function foldedScope(scope: string): string {
  return scope.trim().toLowerCase().replace(/[_-]+/g, '');
}

function scopeMovesFunds(scope: string): boolean {
  const folded = foldedScope(scope);
  return folded.includes('withdraw') || folded.includes('transfer');
}

export function assertTradeOnly(credentials: VenueCredentials): void {
  const scopes = credentials.scopes;
  const blank = scopes.every((scope) => foldedScope(scope) === '');
  if (blank) {
    throw new VenueCredentialScopeError(
      credentials.venueId,
      scopes,
      `${credentials.venueId}: refusing a key with no scopes — ` +
        'connect keys must be trade-only (§27 Venue Vault). Re-issue the key without withdrawal rights.',
    );
  }
  const refused = scopes.filter(scopeMovesFunds);
  if (refused.length > 0) {
    throw new VenueCredentialScopeError(
      credentials.venueId,
      refused,
      `${credentials.venueId}: refusing a key with ${refused.join(', ')} permission — ` +
        'connect keys must be trade-only (§27 Venue Vault). Re-issue the key without withdrawal rights.',
    );
  }
}

export function requireCredentials(venueId: string, operation: string, credentials: VenueCredentials | null | undefined): VenueCredentials {
  if (!credentials) {
    throw new VenueCredentialsMissingError(
      venueId,
      operation,
      `${venueId}.${operation} needs API credentials and none are configured. ` +
        'Public market data works without keys; trading and account state do not. ' +
        'The owner must issue a TRADE-ONLY key for this venue and load it through the Venue Vault (§27). ' +
        'This call is refused rather than simulated — a fabricated order status is worse than an outage.',
    );
  }
  assertTradeOnly(credentials);
  return credentials;
}
