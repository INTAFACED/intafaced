import type {
  Balances,
  CreateOrderRequest,
  FundingRate,
  Market,
  OHLCV,
  Order,
  OrderBook,
  Position,
  Ticker,
  Timeframe,
  Trade,
  TradingFee,
} from './schemas.js';

export interface ExchangeApi {
  fetchMarkets(): Promise<Market[]>;
  fetchTicker(symbol: string): Promise<Ticker>;
  fetchTickers(symbols?: string[]): Promise<Record<string, Ticker>>;
  fetchOrderBook(symbol: string, limit?: number): Promise<OrderBook>;
  fetchOHLCV(symbol: string, timeframe: Timeframe, since?: number, limit?: number): Promise<OHLCV[]>;
  fetchTrades(symbol: string, since?: number, limit?: number): Promise<Trade[]>;
  fetchFundingRate(symbol: string): Promise<FundingRate>;
  fetchTradingFees(): Promise<Record<string, TradingFee>>;

  fetchBalance(): Promise<Balances>;
  createOrder(request: CreateOrderRequest): Promise<Order>;
  cancelOrder(id: string, symbol: string): Promise<Order>;
  cancelAllOrders(symbol?: string): Promise<Order[]>;
  fetchOrder(id: string, symbol: string): Promise<Order>;
  fetchOpenOrders(symbol?: string, since?: number, limit?: number): Promise<Order[]>;
  fetchClosedOrders(symbol?: string, since?: number, limit?: number): Promise<Order[]>;
  fetchMyTrades(symbol?: string, since?: number, limit?: number): Promise<Trade[]>;
  fetchPositions(symbols?: string[]): Promise<Position[]>;
  setLeverage(leverage: string, symbol: string): Promise<void>;
  setMarginMode(mode: 'cross' | 'isolated', symbol: string): Promise<void>;
}

export const REST_ROUTES = {
  fetchMarkets: { method: 'GET', path: '/api/v1/markets', scope: null },
  fetchTicker: { method: 'GET', path: '/api/v1/ticker/:symbol', scope: null },
  fetchTickers: { method: 'GET', path: '/api/v1/tickers', scope: null },
  fetchOrderBook: { method: 'GET', path: '/api/v1/orderbook/:symbol', scope: null },
  fetchOHLCV: { method: 'GET', path: '/api/v1/ohlcv/:symbol', scope: null },
  fetchTrades: { method: 'GET', path: '/api/v1/trades/:symbol', scope: null },
  fetchFundingRate: { method: 'GET', path: '/api/v1/funding-rate/:symbol', scope: null },

  fetchTradingFees: { method: 'GET', path: '/api/v1/account/fees', scope: 'trade:read' },
  fetchBalance: { method: 'GET', path: '/api/v1/account/balance', scope: 'trade:read' },
  createOrder: { method: 'POST', path: '/api/v1/orders', scope: 'trade:write' },
  cancelOrder: { method: 'DELETE', path: '/api/v1/orders/:id', scope: 'trade:write' },
  cancelAllOrders: { method: 'DELETE', path: '/api/v1/orders', scope: 'trade:write' },
  fetchOrder: { method: 'GET', path: '/api/v1/orders/:id', scope: 'trade:read' },
  fetchOpenOrders: { method: 'GET', path: '/api/v1/orders/open', scope: 'trade:read' },
  fetchClosedOrders: { method: 'GET', path: '/api/v1/orders/closed', scope: 'trade:read' },
  fetchMyTrades: { method: 'GET', path: '/api/v1/account/trades', scope: 'trade:read' },
  fetchPositions: { method: 'GET', path: '/api/v1/positions', scope: 'trade:read' },
  setLeverage: { method: 'POST', path: '/api/v1/positions/leverage', scope: 'trade:write' },
  setMarginMode: { method: 'POST', path: '/api/v1/positions/margin-mode', scope: 'trade:write' },
} as const satisfies Record<string, { method: string; path: string; scope: string | null }>;

export type RestRouteName = keyof typeof REST_ROUTES;

export const WS_CHANNELS = {
  orderbook: { private: false, description: 'Depth snapshots and deltas, sequenced by engine nonce' },
  trades: { private: false, description: 'Public tape' },
  ticker: { private: false, description: '24h rolling statistics' },
  ohlcv: { private: false, description: 'Live candle updates' },
  orders: { private: true, scope: 'trade:read', description: "The principal's own order lifecycle" },
  positions: { private: true, scope: 'trade:read', description: "The principal's own positions and liquidation prices" },
  balance: { private: true, scope: 'trade:read', description: 'Ledger balance projection updates' },
} as const;

export type WsChannel = keyof typeof WS_CHANNELS;

export const RATE_LIMITS = {
  publicPerMinute: 300,
  privatePerMinute: 300,
} as const;
