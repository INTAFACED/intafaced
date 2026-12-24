import { REST_ROUTES, type RestRouteName } from '@intafaced/exchange-contract';

export type CcxtCapabilityKind = 'supported' | 'refuse' | 'conditional';

export type CcxtRefuseWireShape = 'ccxt' | 'domain';

export type CcxtRefuseArm = {
  readonly id: string;
  readonly routeName: string;
  readonly method: string;
  readonly path: string;
  readonly httpStatus: 400 | 403 | 501 | 503;
  readonly ccxtCode: string;
  readonly intafacedCode: string;
  readonly wireShape: CcxtRefuseWireShape;
  readonly when: string;
};

export type CcxtCapabilityRow = {
  readonly name: string;
  readonly method: string;
  readonly path: string;
  readonly auth: 'public' | 'private';
  readonly scope: string | null;
  readonly kind: CcxtCapabilityKind;
  readonly refuseArmIds: readonly string[];
  readonly notes: string;
};

export const CCXT_REFUSE_ARMS: readonly CcxtRefuseArm[] = [
  {
    id: 'fundingRateSpot',
    routeName: 'fetchFundingRate',
    method: 'GET',
    path: '/api/v1/funding-rate/:symbol',
    httpStatus: 501,
    ccxtCode: 'NotSupported',
    intafacedCode: 'trade.funding_rate_spot_market',
    wireShape: 'ccxt',
    when: 'market.kind is spot — never invent fundingRate "0"',
  },
  {
    id: 'fundingRateUnavailable',
    routeName: 'fetchFundingRate',
    method: 'GET',
    path: '/api/v1/funding-rate/:symbol',
    httpStatus: 501,
    ccxtCode: 'NotSupported',
    intafacedCode: 'trade.funding_rate_unavailable',
    wireShape: 'ccxt',
    when: 'non-spot market with no published funding rate (dep missing or null quote)',
  },
  {
    id: 'createOrderOwnBook',
    routeName: 'createOrder',
    method: 'POST',
    path: '/api/v1/orders',
    httpStatus: 503,
    ccxtCode: 'OnMaintenance',
    intafacedCode: 'trade.spot_disabled',
    wireShape: 'ccxt',
    when: 'the market is not a paper option: we run no order book of our own; orders go to your own venue account through /api/v1/venue',
  },
] as const;

const refuseIds = (...ids: string[]): readonly string[] => ids;

function route(name: RestRouteName, kind: CcxtCapabilityKind, refuseArmIds: readonly string[], notes: string): CcxtCapabilityRow {
  const r = REST_ROUTES[name];
  return {
    name,
    method: r.method,
    path: r.path,
    auth: r.scope === null ? 'public' : 'private',
    scope: r.scope,
    kind,
    refuseArmIds,
    notes,
  };
}

export const CCXT_CAPABILITY_MATRIX: readonly CcxtCapabilityRow[] = [
  {
    name: 'fetchCapabilities',
    method: 'GET',
    path: '/api/v1/capabilities',
    auth: 'public',
    scope: null,
    kind: 'supported',
    refuseArmIds: [],
    notes: 'Serves this matrix + refuseArms JSON — claim ≡ wire for integrators',
  },

  route('fetchMarkets', 'supported', [], 'List listings; paper + schedule flags on wire'),
  route(
    'fetchTicker',
    'supported',
    [],
    'Our own markets have no book, so this refuses trade.matching_unavailable; the venue ones are /api/v1/venue/tickers',
  ),
  route('fetchTickers', 'supported', [], 'A market with no book is left out of the map, never shown with an empty price'),
  route(
    'fetchOrderBook',
    'supported',
    [],
    'Our own markets have no book, so this refuses trade.matching_unavailable; venue depth is /api/v1/venue/book',
  ),
  route('fetchOHLCV', 'supported', [], 'Candles from real fill tape only; gap ≠ zero candle'),
  route('fetchTrades', 'supported', [], 'Public tape; optional since= ms'),
  route(
    'fetchFundingRate',
    'conditional',
    refuseIds('fundingRateSpot', 'fundingRateUnavailable'),
    'Spot always refuse; futures only when a rate is published — never invent 0',
  ),

  route('fetchTradingFees', 'supported', [], 'Per-market maker/taker fee rates'),
  route('fetchBalance', 'supported', [], 'Ledger balances for principal'),
  route(
    'createOrder',
    'supported',
    refuseIds('createOrderOwnBook'),
    'Paper options only, as a limit order with practice money; every other market refuses: place those with /api/v1/venue',
  ),
  route('cancelOrder', 'supported', [], 'Cancel one open paper option order by id'),
  route('fetchOrder', 'supported', [], 'One order by id'),
  route('fetchOpenOrders', 'supported', [], 'Open orders; optional symbol'),
  route('fetchClosedOrders', 'supported', [], 'Closed orders; optional symbol/since/limit'),
  route('fetchMyTrades', 'supported', [], 'Account fills; optional symbol/since/limit'),
  route('fetchPositions', 'supported', [], 'Open/closing futures rows; [] when none; null markSource proves no list-time valuation'),

  {
    name: 'previewOrder',
    method: 'POST',
    path: '/api/v1/orders/preview',
    auth: 'private',
    scope: 'trade:read',
    kind: 'supported',
    refuseArmIds: [],
    notes: 'What a paper option order would cost and why it would be refused (decimal strings). Places nothing and posts nothing.',
  },
  {
    name: 'fetchLedger',
    method: 'GET',
    path: '/api/v1/ledger',
    auth: 'private',
    scope: 'trade:read',
    kind: 'supported',
    refuseArmIds: [],
    notes:
      "The caller's balance changes, newest first, from svc-ledger: limit 1..200 required (blank refuses), optional code and cursor; each line carries its ledger transaction (referenceId) and entry id.",
  },
  {
    name: 'createStatementExport',
    method: 'POST',
    path: '/api/v1/statements',
    auth: 'private',
    scope: 'trade:read',
    kind: 'supported',
    refuseArmIds: [],
    notes:
      "A statement of the caller's orders, trades and ledger lines for a finished range. Body {from, to, requestKey}; one job per key (the same key answers the same job, another range refuses).",
  },
  {
    name: 'fetchStatementExport',
    method: 'GET',
    path: '/api/v1/statements/:id',
    auth: 'private',
    scope: 'trade:read',
    kind: 'supported',
    refuseArmIds: [],
    notes: "One of the caller's statement jobs; another person's reads as not found.",
  },
  {
    name: 'fetchStatementExportFile',
    method: 'GET',
    path: '/api/v1/statements/:id/file',
    auth: 'private',
    scope: 'trade:read',
    kind: 'supported',
    refuseArmIds: [],
    notes: "The finished statement's CSV, with its SHA-256 in x-intafaced-sha256.",
  },
] as const;
