import { testChain } from '../../options/fixtures.ts';

// The options world the desk's Options layout reads on the demo world: paper (TEST) contracts, no settlement rule published.

/** svc-trade's options policy as it answers with no settlement rule published (`optionsPolicyAnswer`, trade-call-schemas.ts). */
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

/** svc-trade's options catalogue with the TEST figures of a test stack (`optionsCatalogueAnswer`, trade-call-schemas.ts). */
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
