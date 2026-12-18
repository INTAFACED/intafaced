// GENERATED from the desk design's recorded routes and specs (design commit 61e38e1) by the
// private contract generator. Do not edit by hand: change the route table and generate again.

/** One response per route with a sourced body: our shape, our placeholder values. */
export const DESK_API_VECTORS: Readonly<Record<string, unknown>> = {
  'accounts.list': {
    accounts: [
      {
        address: 'sample',
        buyingPower: '101.25',
        withdrawable: '101.25',
        collateral: '101.25',
        collateralOnHold: '101.25',
        spotBuyingPower: '101.25',
      },
    ],
  },
  'accounts.buyingPowerBreakdown': {
    buyingPower: '101.25',
    crossMargin: false,
    address: 'sample',
  },
  'accounts.cashBuyingPower': {
    address: 'sample',
    collateralToken: 'sample',
    buyingPower: '101.25',
    buyingPowerToken: 'sample',
    withdrawable: '101.25',
    accountValue: '101.25',
  },
  'notices.banners': {
    banners: [],
  },
  'notices.sheet': {
    sheet: null,
  },
  'accounts.derivativesFlags': {
    hasPerpPosition: false,
  },
  'accounts.spotHoldings': {
    holdings: [],
  },
  'markets.spotPairs': {
    pairs: [
      {
        baseToken: 'sample',
        baseTokenName: 'sample',
        id: '00000000-0000-4000-8000-000000000001',
        sizeStep: '101.25',
        name: 'sample',
        quoteToken: 'sample',
        symbol: 'sample',
        tradingStatus: 'sample',
      },
    ],
  },
  'watchlists.list': {
    watchlists: [
      {
        displayName: 'sample',
        id: '00000000-0000-4000-8000-000000000001',
        marketCount: 1,
      },
    ],
  },
  'watchlists.items': {
    items: [
      {
        watchlistId: '00000000-0000-4000-8000-000000000001',
        symbol: 'sample',
        name: 'sample',
        mid: 1.5,
        bid: 1.5,
        ask: 1.5,
        price24hAgo: 1.5,
        change24hPct: 1.5,
      },
    ],
    watchlistName: 'sample',
  },
  'watchlists.listItems': {
    items: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        marketKind: 'sample',
        symbol: 'sample',
        name: 'sample',
      },
    ],
    complete: false,
  },
  'accounts.derivativesBuyingPower': {
    buyingPower: '101.25',
    perpBuyingPower: '101.25',
    perpEquity: '101.25',
    marginUsed: '101.25',
  },
  'desk.linkGroups': {
    linkGroups: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        linked: false,
        colour: 'sample',
        widgets: ['00000000-0000-4000-8000-000000000001'],
        marketKind: 'sample',
        symbol: 'sample',
      },
    ],
  },
  'desk.layouts': {
    layouts: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        name: 'sample',
        widgets: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            kind: 'sample',
            x: 1,
            y: 1,
            height: 1,
            width: 1,
          },
        ],
      },
    ],
  },
  'desk.layout': {
    layout: {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'sample',
      widgets: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          kind: 'sample',
          x: 1,
          y: 1,
          height: 1,
          width: 1,
        },
      ],
    },
  },
  'desk.settings': {
    orderDefaults: {
      perpTimeInForce: 'sample',
      spotTimeInForce: 'sample',
    },
    privacy: false,
    theme: 'sample',
  },
  'desk.widgets': {
    widgets: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        kind: 'sample',
      },
    ],
  },
  'desk.chartSettings': {
    id: '00000000-0000-4000-8000-000000000001',
    chart: {
      favouriteIntervals: [],
      snap: false,
      gridLines: false,
      zoom: 'sample',
      highLow: false,
      volume: 'sample',
      openOrders: false,
      orderKinds: {
        market: false,
        limit: false,
        stopMarket: false,
        stopLimit: false,
        trailingStop: false,
      },
      openPositions: 'sample',
      compareMarkers: false,
      mainName: false,
      showChange: false,
      alertLevels: false,
      stackLabels: false,
    },
    orderDefaults: {
      perpTimeInForce: 'sample',
      spotTimeInForce: 'sample',
    },
  },
  'desk.ladderSettings': {
    orderDefaults: {
      spotTimeInForce: 'sample',
      perpTimeInForce: 'sample',
    },
  },
  'charts.comparisons': {
    comparisons: [],
  },
  'charts.drawings': {
    drawings: [],
  },
  'markets.instruments': {
    markets: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        status: 'sample',
        displayName: 'sample',
        name: 'sample',
        tradable: false,
        symbol: 'sample',
        initialMarginRatio: '101.25',
        tickSize: '101.25',
        kind: 'sample',
      },
    ],
  },
  'markets.stats': {
    price24hAgo: '101.25',
    high24h: '101.25',
    low24h: '101.25',
    volume24h: '101.25',
    market: 'https://intafaced.invalid/desk',
  },
  'markets.quotes': {
    quotes: [
      {
        ask: '101.25',
        bid: '101.25',
        last: '101.25',
        price24hAgo: '101.25',
        symbol: 'sample',
        halted: false,
        traded: false,
        asOf: '2026-12-01T00:00:00.000Z',
        marketId: '00000000-0000-4000-8000-000000000001',
        status: 'sample',
      },
    ],
  },
  'markets.hours': {
    date: '2026-12-01',
    open: false,
    continuous: false,
  },
  'alerts.history': {
    triggers: [],
    cursor: 'sample',
  },
  'alerts.list': {
    cursor: 'sample',
    alerts: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        marketId: '00000000-0000-4000-8000-000000000001',
        symbol: 'sample',
        active: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        price: '101.25',
      },
    ],
    atLimit: false,
  },
  'notices.stack': {
    notices: [
      {
        id: 'sample',
        category: 1,
        title: 'sample',
        body: 'sample',
        link: 'https://intafaced.invalid/desk',
        createdAt: '2026-12-01T00:00:00.000Z',
        read: false,
      },
    ],
  },
  'portfolio.summary': {
    value: {
      collateral: 'sample',
      perpNotional: 'sample',
      marginUsed: 'sample',
    },
    returns: [
      {
        period: 'sample',
        pnl: 'sample',
      },
    ],
    currency: 'sample',
  },
  'positions.list': {
    positions: [],
  },
  'positions.get': {
    marketId: '00000000-0000-4000-8000-000000000001',
    symbol: 'sample',
    address: 'sample',
    entryPrice: '101.25',
    size: '101.25',
    asOf: '2026-12-01T00:00:00.000Z',
  },
  'account.user': {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'sample',
    emailVerified: false,
    createdAt: '2026-12-01T00:00:00.000Z',
  },
  'orders.recent': {
    orders: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        marketKind: 'sample',
        symbol: 'sample',
        orderType: 'sample',
        createdAt: '2026-12-01T00:00:00.000Z',
        size: 'sample',
        limitPrice: 'sample',
        priceToken: 'sample',
        timeInForce: 'sample',
        updatedAt: '2026-12-01T00:00:00.000Z',
        filledSize: 'sample',
        side: 'sample',
        cancellable: false,
        status: 'sample',
      },
    ],
  },
  'desk.updateSettings': {
    orderDefaults: {
      perpTimeInForce: 'sample',
      spotTimeInForce: 'sample',
    },
    privacy: false,
    theme: 'sample',
  },
  'desk.updateWidgetSettings': {
    widget: {
      id: '00000000-0000-4000-8000-000000000001',
      kind: 'sample',
      chart: {
        interval: {
          count: 1,
          unit: 'sample',
        },
        mode: 'sample',
        snap: false,
      },
    },
  },
  'scanner.scans': {
    screens: [
      {
        id: '00000000-0000-4000-8000-000000000001',
        name: 'sample',
      },
    ],
  },
  'scanner.results': {
    screen: {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'sample',
    },
  },
};
