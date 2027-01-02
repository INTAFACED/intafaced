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
  fetchOrder: { method: 'GET', path: '/api/v1/orders/:id', scope: 'trade:read' },
  fetchOpenOrders: { method: 'GET', path: '/api/v1/orders/open', scope: 'trade:read' },
  fetchClosedOrders: { method: 'GET', path: '/api/v1/orders/closed', scope: 'trade:read' },
  fetchMyTrades: { method: 'GET', path: '/api/v1/account/trades', scope: 'trade:read' },
  fetchPositions: { method: 'GET', path: '/api/v1/positions', scope: 'trade:read' },
} as const satisfies Record<string, { method: string; path: string; scope: string | null }>;

export type RestRouteName = keyof typeof REST_ROUTES;

export const RATE_LIMITS = {
  publicPerMinute: 300,
  privatePerMinute: 300,
} as const;
