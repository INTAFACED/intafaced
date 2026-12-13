import { testChain } from '../../src/features/trade/screen/options/fixtures.ts';

const OPTION_MARKETS = testChain;

export const OPTIONS_POLICY = {
  socket: 'socket.options-settlement-asset-law',
  settlementLawUnsetCode: 'trade.options_settlement_law_unset',
  fixingUnconfiguredCode: 'trade.options_fixing_unconfigured',
  termsIncompleteCode: 'trade.options_terms_incomplete',
  settlementAssetLawStamped: false,
  settlementFixingConfigured: false,
  statusLine: 'TEST',
  residual: 'TEST',
  blockers: ['settlement_asset_law', 'settlement_fixing', 'european_terms'],
  allowed: {
    nonOptionsListing: true,
    optionsListing: false,
    optionsOrders: true,
    paperOptionsOrders: true,
    liveOptionsOrders: false,
  },
  europeanOnly: true,
  fullCollateralV1: true,
  inventsLiveSet: false,
  inventsSettlementAsset: false,
  inventsIvSurface: false,
  ordersStillRefuseUntilEngine: false,
  liveOrdersStillRefuse: true,
  paperEngine: true,
};

export const OPTIONS_CATALOGUE = {
  rows: testChain
    .filter((m) => m.strike)
    .map((m) => ({
      marketId: m.symbol,
      symbol: m.symbol,
      underlying: m.base,
      expiry: m.expiryDatetime,
      strike: m.strike,
      type: m.optionType,
      style: 'european',
      settlement: 'TEST',
      bid: '1830',
      ask: '1890',
      iv: '0.54',
      openInterest: '845',
      volume: '312',
      chanceOfProfit: { buy: '0.2178', sell: '0.7805' },
      delta: '0.3301',
      test: true,
      quoteSource: null,
      quoteReason: 'no_quote_feed',
    })),
  nextCursor: null,
  reason: 'trade.options_settlement_law_unset',
  quoteReason: 'no_quote_feed',
};

const ok = (data) => ({ status: 200, json: { result: { data } } });

export function optionsAnswer(url, method, { signedIn, recorded }) {
  if (method !== 'GET') return null;
  if (url.pathname === '/api/trade/trpc/options.policy') return ok(OPTIONS_POLICY);
  if (url.pathname === '/api/trade/trpc/options.catalogue' && signedIn) {
    let underlying;
    try {
      ({ underlying } = JSON.parse(url.searchParams.get('input') ?? '{}') ?? {});
    } catch {
      return null;
    }
    return ok({ ...OPTIONS_CATALOGUE, rows: OPTIONS_CATALOGUE.rows.filter((row) => !underlying || row.underlying === underlying) });
  }
  if (url.pathname === '/api/v1/markets') {
    const markets = recorded();
    const rows = markets?.status === 200 && Array.isArray(markets.json) ? markets.json : [];
    return { status: 200, json: [...rows.filter((m) => !m.option), ...OPTION_MARKETS] };
  }
  return null;
}
