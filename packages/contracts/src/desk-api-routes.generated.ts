// GENERATED from the desk design's recorded routes and specs (design commit 61e38e1) by the
// private contract generator. Do not edit by hand: change the route table and generate again.

import { z } from 'zod';
import { decimal, isoDate, isoDateTime, sourced, type DeskRoute } from './desk-api-kit.js';
import { notifyNoticeEntrySchema } from './notify-public-notices.js';
import { venueBalanceSchema, venuePositionSchema } from './trade-venue-door.js';
import { marketSymbolSchema } from './market-symbol.js';
import { deskDrawingDocSchema } from './desk-settings-preferences.js';
import { alertTriggerSchema } from './notify-room.js';

/** GET /desk/v1/accounts */
export const accountsListResponse = z
  .object({
    accounts: z.array(
      z
        .object({
          address: sourced(z.string(), 'hyperliquid:user address'),
          buyingPower: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
          withdrawable: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
          collateral: sourced(decimal, 'hyperliquid:spotClearinghouseState.balances[USDC].total'),
          collateralOnHold: sourced(decimal, 'hyperliquid:spotClearinghouseState.balances[USDC].hold'),
          spotBuyingPower: sourced(decimal, 'hyperliquid:spotClearinghouseState.balances[USDC].total-hold'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/accounts/{accountId}/buying-power/breakdown */
export const accountsBuyingPowerBreakdownResponse = z
  .object({
    buyingPower: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
    crossMargin: sourced(z.boolean(), 'hyperliquid:activeAssetData.leverage (cross margin is always on)'),
    address: sourced(z.string(), 'hyperliquid:user address'),
  })
  .strict();

/** GET /desk/v1/accounts/{accountId}/buying-power/cash */
export const accountsCashBuyingPowerResponse = z
  .object({
    address: sourced(z.string(), 'hyperliquid:user address'),
    collateralToken: sourced(z.string(), 'hyperliquid:collateral token (USDC)'),
    buyingPower: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
    buyingPowerToken: sourced(z.string(), 'hyperliquid:collateral token (USDC)'),
    withdrawable: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
    accountValue: sourced(decimal, 'hyperliquid:clearinghouseState.marginSummary.accountValue'),
  })
  .strict();

/** GET /desk/v1/notices/banners */
export const noticesBannersResponse = z
  .object({
    banners: sourced(z.array(notifyNoticeEntrySchema), 'svc-notify:notices (banner surface)'),
  })
  .strict();

/** GET /desk/v1/notices/sheet */
export const noticesSheetResponse = z
  .object({
    sheet: sourced(notifyNoticeEntrySchema.nullable(), 'svc-notify:notices (sheet surface)'),
  })
  .strict();

/** GET /desk/v1/accounts/derivatives-flags */
export const accountsDerivativesFlagsResponse = z
  .object({
    hasPerpPosition: sourced(z.boolean(), 'hyperliquid:clearinghouseState.assetPositions (non-empty)'),
  })
  .strict();

/** GET /desk/v1/accounts/spot-holdings */
export const accountsSpotHoldingsResponse = z
  .object({
    holdings: sourced(z.array(venueBalanceSchema), 'hyperliquid:spotClearinghouseState.balances'),
  })
  .strict();

/** GET /desk/v1/markets/spot-pairs */
export const marketsSpotPairsResponse = z
  .object({
    pairs: z.array(
      z
        .object({
          baseToken: sourced(z.string(), 'hyperliquid:spotMeta.tokens[base].name'),
          baseTokenName: sourced(z.string(), 'hyperliquid:spotMeta.tokens[base].fullName'),
          id: sourced(z.string(), 'hyperliquid:spotMeta.universe[].index'),
          sizeStep: sourced(decimal, 'hyperliquid:spotMeta.tokens[base].szDecimals'),
          name: sourced(z.string(), 'hyperliquid:spotMeta.universe[].name'),
          quoteToken: sourced(z.string(), 'hyperliquid:spotMeta.tokens[quote].name'),
          symbol: sourced(z.string(), 'hyperliquid:spotMeta.universe[].name'),
          tradingStatus: sourced(z.string(), 'hyperliquid:spotMeta.universe[].isCanonical'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/watchlists */
export const watchlistsListResponse = z
  .object({
    watchlists: z.array(
      z
        .object({
          displayName: sourced(z.string(), 'svc-identity:watchlist.name'),
          id: sourced(z.string(), 'svc-identity:watchlist.id'),
          marketCount: sourced(z.number().int(), 'svc-identity:watchlist.symbols.length'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/watchlists/items */
export const watchlistsItemsResponse = z
  .object({
    items: z.array(
      z
        .object({
          watchlistId: sourced(z.string(), 'svc-identity:watchlist.id'),
          symbol: sourced(z.string(), 'svc-identity:watchlist.symbols[]'),
          name: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
          mid: sourced(z.number(), 'hyperliquid:allMids'),
          bid: sourced(z.number(), 'hyperliquid:l2Book.levels[0][0].px'),
          ask: sourced(z.number(), 'hyperliquid:l2Book.levels[1][0].px'),
          price24hAgo: sourced(z.number(), 'hyperliquid:metaAndAssetCtxs.prevDayPx'),
          change24hPct: sourced(z.number(), 'ours: (markPx - prevDayPx) / prevDayPx from metaAndAssetCtxs'),
        })
        .strict(),
    ),
    watchlistName: sourced(z.string(), 'svc-identity:watchlist.name'),
  })
  .strict();

/** GET /desk/v1/watchlists/{watchlistId}/items */
export const watchlistsListItemsResponse = z
  .object({
    items: z.array(
      z
        .object({
          id: sourced(z.string(), 'svc-identity:watchlist.symbols[]'),
          marketKind: sourced(z.string(), 'hyperliquid:market kind (perpetual|spot)'),
          symbol: sourced(z.string(), 'svc-identity:watchlist.symbols[]'),
          name: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
        })
        .strict(),
    ),
    complete: sourced(z.boolean(), 'svc-identity:watchlist (always whole)'),
  })
  .strict();

/** GET /desk/v1/accounts/{accountId}/buying-power/derivatives */
export const accountsDerivativesBuyingPowerResponse = z
  .object({
    buyingPower: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
    perpBuyingPower: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
    perpEquity: sourced(decimal, 'hyperliquid:clearinghouseState.marginSummary.accountValue'),
    marginUsed: sourced(decimal, 'hyperliquid:clearinghouseState.marginSummary.totalMarginUsed'),
  })
  .strict();

/** GET /desk/v1/desk/link-groups */
export const deskLinkGroupsResponse = z
  .object({
    linkGroups: z.array(
      z
        .object({
          id: sourced(z.string(), 'svc-identity:trade.desk.layouts link colour'),
          linked: sourced(z.boolean(), 'ours: a link colour is set'),
          colour: sourced(z.string(), 'svc-identity:trade.desk.layouts link colour'),
          widgets: z.array(sourced(z.string(), 'svc-identity:trade.desk.layouts linked widgets')),
          marketKind: sourced(z.string(), 'svc-identity:trade.desk.layouts link market kind'),
          symbol: sourced(z.string(), 'svc-identity:trade.desk.layouts link symbol'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/desk/layouts */
export const deskLayoutsResponse = z
  .object({
    layouts: z.array(
      z
        .object({
          id: sourced(z.string(), 'svc-identity:layout.id'),
          name: sourced(z.string(), 'svc-identity:layout.name'),
          widgets: z.array(
            z
              .object({
                id: sourced(z.string(), 'svc-identity:layout widget id'),
                kind: sourced(z.string(), 'svc-identity:layout widget kind'),
                x: sourced(z.number().int(), 'svc-identity:layout grid'),
                y: sourced(z.number().int(), 'svc-identity:layout grid'),
                height: sourced(z.number().int(), 'svc-identity:layout grid'),
                width: sourced(z.number().int(), 'svc-identity:layout grid'),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/desk/layouts/{layoutId} */
export const deskLayoutResponse = z
  .object({
    layout: z
      .object({
        id: sourced(z.string(), 'svc-identity:layout.id'),
        name: sourced(z.string(), 'svc-identity:layout.name'),
        widgets: z.array(
          z
            .object({
              id: sourced(z.string(), 'svc-identity:layout widget id'),
              kind: sourced(z.string(), 'svc-identity:layout widget kind'),
              x: sourced(z.number().int(), 'svc-identity:layout grid'),
              y: sourced(z.number().int(), 'svc-identity:layout grid'),
              height: sourced(z.number().int(), 'svc-identity:layout grid'),
              width: sourced(z.number().int(), 'svc-identity:layout grid'),
            })
            .strict(),
        ),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/desk/settings */
export const deskSettingsResponse = z
  .object({
    orderDefaults: z
      .object({
        perpTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
        spotTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
      })
      .strict(),
    privacy: sourced(z.boolean(), 'svc-identity:trade.desk.settings privacy'),
    theme: sourced(z.string(), 'svc-identity:preferences theme (dark only in the beta)'),
  })
  .strict();

/** GET /desk/v1/desk/widget-settings */
export const deskWidgetsResponse = z
  .object({
    widgets: z.array(
      z
        .object({
          id: sourced(z.string(), 'svc-identity:trade.desk.settings table sort key'),
          kind: sourced(z.string(), 'svc-identity:trade.desk.settings table sort key'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/desk/widget-types/chart/settings */
export const deskChartSettingsResponse = z
  .object({
    id: sourced(z.string(), 'svc-identity:trade.desk.settings (one document per account)'),
    chart: z
      .object({
        favouriteIntervals: sourced(z.array(z.string()), 'svc-identity:trade.desk.settings chart intervals'),
        snap: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.snap'),
        gridLines: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart switches.gridLines'),
        zoom: sourced(z.string(), 'svc-identity:trade.desk.settings chart look.zoom'),
        highLow: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.highLow'),
        volume: sourced(z.string(), 'svc-identity:trade.desk.settings chart look (volume study)'),
        openOrders: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.openOrders'),
        orderKinds: z
          .object({
            market: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.orderKinds.market'),
            limit: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.orderKinds.limit'),
            stopMarket: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.orderKinds.stopMarket'),
            stopLimit: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.orderKinds.stopLimit'),
            trailingStop: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.orderKinds.trailingStop'),
          })
          .strict(),
        openPositions: sourced(z.string(), 'svc-identity:trade.desk.settings chart look.openPositions'),
        compareMarkers: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.compareMarkers'),
        mainName: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.mainName'),
        showChange: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart switches.showChange'),
        alertLevels: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart switches.alertLevels'),
        stackLabels: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.stackLabels'),
      })
      .strict(),
    orderDefaults: z
      .object({
        perpTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
        spotTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/desk/widget-types/ladder/settings */
export const deskLadderSettingsResponse = z
  .object({
    orderDefaults: z
      .object({
        spotTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
        perpTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/charts/comparisons */
export const chartsComparisonsResponse = z
  .object({
    comparisons: sourced(z.array(marketSymbolSchema), 'svc-identity:trade.desk.settings comparisons (market symbols)'),
  })
  .strict();

/** GET /desk/v1/charts/drawings */
export const chartsDrawingsResponse = z
  .object({
    drawings: sourced(z.array(deskDrawingDocSchema.shape.drawings.element), 'svc-identity:trade.desk.settings drawings document'),
  })
  .strict();

/** GET /desk/v1/markets/instruments */
export const marketsInstrumentsResponse = z
  .object({
    markets: z.array(
      z
        .object({
          id: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
          status: sourced(z.string(), 'hyperliquid:meta.universe[].isDelisted'),
          displayName: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
          name: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
          tradable: sourced(z.boolean(), 'hyperliquid:meta.universe[].isDelisted (negated)'),
          symbol: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
          initialMarginRatio: sourced(decimal, 'hyperliquid:meta.universe[].maxLeverage (1/maxLeverage)'),
          tickSize: sourced(decimal, 'ours: tick from szDecimals (venue-hyperliquid market-terms)'),
          kind: sourced(z.string(), 'hyperliquid:market kind (perpetual|spot)'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/markets/{marketId}/stats */
export const marketsStatsResponse = z
  .object({
    price24hAgo: sourced(decimal, 'hyperliquid:metaAndAssetCtxs.prevDayPx (the price 24 hours ago: trading is continuous)'),
    high24h: sourced(decimal, 'hyperliquid:candleSnapshot 1d.h'),
    low24h: sourced(decimal, 'hyperliquid:candleSnapshot 1d.l'),
    volume24h: sourced(decimal, 'hyperliquid:metaAndAssetCtxs.dayBaseVlm'),
    market: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
  })
  .strict();

/** GET /desk/v1/markets/quotes */
export const marketsQuotesResponse = z
  .object({
    quotes: z.array(
      z
        .object({
          ask: sourced(decimal.nullable(), 'svc-trade:venue tickers.ask (best ask)'),
          bid: sourced(decimal.nullable(), 'svc-trade:venue tickers.bid (best bid)'),
          last: sourced(decimal.nullable(), 'svc-trade:venue tickers.last, else .mark for a perpetual'),
          price24hAgo: sourced(decimal.nullable(), 'svc-trade:venue tickers.open (the price 24 hours ago: trading is continuous)'),
          symbol: sourced(z.string(), 'svc-trade:venue tickers.symbol'),
          halted: sourced(z.boolean().nullable(), "ours: svc-trade venue market-states.status is 'halted'"),
          traded: sourced(z.boolean(), 'ours: a last price exists'),
          asOf: sourced(isoDateTime, 'svc-trade:venue tickers.asOf'),
          marketId: sourced(z.string(), 'svc-trade:venue tickers.symbol'),
          status: sourced(z.string().nullable(), 'svc-trade:venue market-states.status'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/markets/{marketId}/hours/{date} */
export const marketsHoursResponse = z
  .object({
    date: sourced(isoDate, 'ours: the asked date'),
    open: sourced(z.boolean(), 'ours: always true (continuous trading)'),
    continuous: sourced(z.boolean(), 'ours: always true (continuous trading)'),
  })
  .strict();

/** GET /desk/v1/alerts/history */
export const alertsHistoryResponse = z
  .object({
    triggers: sourced(z.array(alertTriggerSchema), 'svc-notify:alert triggers'),
    cursor: sourced(z.string(), 'svc-notify:alerts cursor'),
  })
  .strict();

/** GET /desk/v1/alerts */
export const alertsListResponse = z
  .object({
    cursor: sourced(z.string(), 'svc-notify:alerts cursor'),
    alerts: z.array(
      z
        .object({
          id: sourced(z.string(), 'svc-notify:alert.id'),
          marketId: sourced(z.string(), 'svc-notify:alert.symbol'),
          symbol: sourced(z.string(), 'svc-notify:alert.symbol'),
          active: sourced(z.boolean(), 'svc-notify:alert.active'),
          createdAt: sourced(isoDateTime, 'svc-notify:alert.createdAt'),
          updatedAt: sourced(isoDateTime, 'svc-notify:alert.updatedAt'),
          price: sourced(decimal, 'svc-notify:alert.price'),
        })
        .strict(),
    ),
    atLimit: sourced(z.boolean(), 'svc-notify:alert quota'),
  })
  .strict();

/** GET /desk/v1/notices */
export const noticesStackResponse = z
  .object({
    notices: z.array(
      z
        .object({
          id: sourced(z.string(), 'svc-notify:notice.id'),
          category: sourced(z.number().int(), 'svc-notify:notice.category'),
          title: sourced(z.string(), 'svc-notify:notice.title'),
          body: sourced(z.string(), 'svc-notify:notice.body'),
          link: sourced(z.string(), 'svc-notify:notice.link'),
          createdAt: sourced(isoDateTime, 'svc-notify:notice.createdAt'),
          read: sourced(z.boolean(), 'svc-notify:notice.read'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/portfolio/summary */
export const portfolioSummaryResponse = z
  .object({
    value: z
      .object({
        collateral: sourced(z.string(), 'hyperliquid:spotClearinghouseState.balances[USDC].total'),
        perpNotional: sourced(z.string(), 'hyperliquid:clearinghouseState.marginSummary.totalNtlPos'),
        marginUsed: sourced(z.string(), 'hyperliquid:clearinghouseState.marginSummary.totalMarginUsed'),
      })
      .strict(),
    returns: z.array(
      z
        .object({
          period: sourced(z.string(), 'hyperliquid:portfolio[].period'),
          pnl: sourced(z.string(), 'hyperliquid:portfolio[].pnlHistory (last)'),
        })
        .strict(),
    ),
    currency: sourced(z.string(), 'hyperliquid:collateral token (USDC)'),
  })
  .strict();

/** GET /desk/v1/positions */
export const positionsListResponse = z
  .object({
    positions: sourced(z.array(venuePositionSchema), 'hyperliquid:clearinghouseState.assetPositions'),
  })
  .strict();

/** GET /desk/v1/positions/{accountId}/{marketId} */
export const positionsGetResponse = z
  .object({
    marketId: sourced(z.string(), 'hyperliquid:clearinghouseState.assetPositions[].position.coin'),
    symbol: sourced(z.string(), 'hyperliquid:clearinghouseState.assetPositions[].position.coin'),
    address: sourced(z.string(), 'hyperliquid:user address'),
    entryPrice: sourced(decimal, 'hyperliquid:clearinghouseState.assetPositions[].position.entryPx'),
    size: sourced(decimal, 'hyperliquid:clearinghouseState.assetPositions[].position.szi'),
    asOf: sourced(isoDateTime, 'hyperliquid:clearinghouseState.time'),
  })
  .strict();

/** GET /desk/v1/account/user */
export const accountUserResponse = z
  .object({
    id: sourced(z.string(), 'svc-identity:user.id'),
    email: sourced(z.string(), 'svc-identity:user.email'),
    emailVerified: sourced(z.boolean(), 'svc-identity:user.emailVerified'),
    createdAt: sourced(isoDateTime, 'svc-identity:user.createdAt'),
  })
  .strict();

/** GET /desk/v1/orders/recent */
export const ordersRecentResponse = z
  .object({
    orders: z.array(
      z
        .object({
          id: sourced(z.string(), 'hyperliquid:order.oid'),
          marketKind: sourced(z.string(), 'hyperliquid:market kind (perpetual|spot)'),
          symbol: sourced(z.string(), 'hyperliquid:order.coin'),
          orderType: sourced(z.string(), 'hyperliquid:order.orderType'),
          createdAt: sourced(isoDateTime, 'hyperliquid:order.timestamp'),
          size: sourced(z.string(), 'hyperliquid:order.origSz'),
          limitPrice: sourced(z.string(), 'hyperliquid:order.limitPx'),
          priceToken: sourced(z.string(), 'hyperliquid:collateral token (USDC)'),
          timeInForce: sourced(z.string(), 'hyperliquid:order.tif'),
          updatedAt: sourced(isoDateTime, 'hyperliquid:historicalOrders.statusTimestamp'),
          filledSize: sourced(z.string(), 'ours: origSz - sz'),
          side: sourced(z.string(), 'hyperliquid:order.side'),
          cancellable: sourced(z.boolean(), 'ours: status is open'),
          status: sourced(z.string(), 'hyperliquid:historicalOrders.status (mapOrderStatus)'),
        })
        .strict(),
    ),
  })
  .strict();

/** PATCH /desk/v1/desk/settings */
export const deskUpdateSettingsResponse = z
  .object({
    orderDefaults: z
      .object({
        perpTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
        spotTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
      })
      .strict(),
    privacy: sourced(z.boolean(), 'svc-identity:trade.desk.settings privacy'),
    theme: sourced(z.string(), 'svc-identity:preferences theme (dark only in the beta)'),
  })
  .strict();

/** PATCH /desk/v1/desk/widget-settings */
export const deskUpdateWidgetSettingsResponse = z
  .object({
    widget: z
      .object({
        id: sourced(z.string(), 'svc-identity:trade.desk.settings (key)'),
        kind: sourced(z.string(), 'svc-identity:trade.desk.settings (key)'),
        chart: z
          .object({
            interval: z
              .object({
                count: sourced(z.number().int(), 'svc-identity:trade.desk.settings chart interval'),
                unit: sourced(z.string(), 'svc-identity:trade.desk.settings chart interval'),
              })
              .strict(),
            mode: sourced(z.string(), 'svc-identity:trade.desk.settings chart look.mode'),
            snap: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.snap'),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/scanner/scans */
export const scannerScansResponse = z
  .object({
    screens: z.array(
      z
        .object({
          id: sourced(z.string(), 'svc-identity:trade.screens saved screen id'),
          name: sourced(z.string(), 'svc-identity:trade.screens saved screen name'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/scanner/{scanId}/results */
export const scannerResultsResponse = z
  .object({
    screen: z
      .object({
        id: sourced(z.string(), 'svc-identity:trade.screens saved screen id'),
        name: sourced(z.string(), 'svc-identity:trade.screens saved screen name'),
      })
      .strict(),
  })
  .strict();

/** The 75 routes the desk design lists, in our names: a served route's response holds only fields with a source; a route with none is not offered. */
export const DESK_ROUTES = [
  {
    id: 'accounts.list',
    method: 'GET',
    path: '/desk/v1/accounts',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/account-summary' },
    response: accountsListResponse,
  },
  {
    id: 'accounts.buyingPowerBreakdown',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/buying-power/breakdown',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/account-summary' },
    response: accountsBuyingPowerBreakdownResponse,
  },
  {
    id: 'accounts.cashBuyingPower',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/buying-power/cash',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/account-summary' },
    response: accountsCashBuyingPowerResponse,
  },
  {
    id: 'accounts.optionsBuyingPower',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/buying-power/options',
    params: ['accountId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'notices.banners',
    method: 'GET',
    path: '/desk/v1/notices/banners',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-notify:notices' },
    mapping: { label: 'ours', call: 'tRPC svc-notify notify.notices' },
    response: noticesBannersResponse,
  },
  {
    id: 'notices.sheet',
    method: 'GET',
    path: '/desk/v1/notices/sheet',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-notify:notices' },
    mapping: { label: 'ours', call: 'tRPC svc-notify notify.notices' },
    response: noticesSheetResponse,
  },
  {
    id: 'listedFutures.contracts',
    method: 'GET',
    path: '/desk/v1/listed-futures/contracts',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'listed-futures', note: 'exchange-listed dated futures; our perps have no expiry' },
    mapping: { label: 'none', reason: 'listed-futures' },
    response: null,
  },
  {
    id: 'listedFutures.marginRequirement',
    method: 'GET',
    path: '/desk/v1/listed-futures/margin',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'listed-futures', note: 'no stored body; exchange-listed futures' },
    mapping: { label: 'none', reason: 'listed-futures' },
    response: null,
  },
  {
    id: 'listedFutures.products',
    method: 'GET',
    path: '/desk/v1/listed-futures/products',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'listed-futures', note: 'exchange-listed futures products' },
    mapping: { label: 'none', reason: 'listed-futures' },
    response: null,
  },
  {
    id: 'listedFutures.sessions',
    method: 'GET',
    path: '/desk/v1/listed-futures/{productId}/sessions/{date}',
    params: ['productId', 'date'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'listed-futures', note: 'no stored body; perps trade continuously' },
    mapping: { label: 'none', reason: 'listed-futures' },
    response: null,
  },
  {
    id: 'charts.indicatorGroups',
    method: 'GET',
    path: '/desk/v1/charts/indicator-groups',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: {
      kind: 'none',
      reason: 'not-offered',
      note: "indicator scripts are the recording's; our chart computes its own indicators client-side",
    },
    mapping: { label: 'none', reason: 'not-offered' },
    response: null,
  },
  {
    id: 'accounts.derivativesFlags',
    method: 'GET',
    path: '/desk/v1/accounts/derivatives-flags',
    params: [],
    query: ['address'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/positions' },
    response: accountsDerivativesFlagsResponse,
  },
  {
    id: 'desk.feedConfig',
    method: 'GET',
    path: '/desk/v1/desk/feed-config',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: {
      kind: 'none',
      reason: 'live-feed',
      note: "names the recording's market-data vendors per asset class; our feed is the venue's",
    },
    mapping: { label: 'none', reason: 'live-feed' },
    response: null,
  },
  {
    id: 'desk.performanceConfig',
    method: 'GET',
    path: '/desk/v1/desk/performance-config',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'vendor-internal', note: 'client tuning constant' },
    mapping: { label: 'none', reason: 'vendor-internal' },
    response: null,
  },
  {
    id: 'desk.refresh',
    method: 'GET',
    path: '/desk/v1/desk/refresh',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'vendor-internal', note: "forced-reload signal of the recording's deploys" },
    mapping: { label: 'none', reason: 'vendor-internal' },
    response: null,
  },
  {
    id: 'accounts.ledgerAccounts',
    method: 'GET',
    path: '/desk/v1/accounts/ledger',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'clearing-book account list' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: null,
  },
  {
    id: 'accounts.aggregatedPositions',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/positions/aggregated',
    params: ['accountId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'unrecorded', note: 'no stored body' },
    mapping: { label: 'none', reason: 'unrecorded' },
    response: null,
  },
  {
    id: 'accounts.costBasis',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/cost-basis',
    params: ['accountId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'unrecorded', note: 'no stored body' },
    mapping: { label: 'none', reason: 'unrecorded' },
    response: null,
  },
  {
    id: 'accounts.futuresEligibility',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/futures-eligibility',
    params: ['accountId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'listed-futures', note: 'eligibility for exchange-listed futures' },
    mapping: { label: 'none', reason: 'listed-futures' },
    response: null,
  },
  {
    id: 'accounts.spotHoldings',
    method: 'GET',
    path: '/desk/v1/accounts/spot-holdings',
    params: [],
    query: ['address', 'nonZeroOnly'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:spotClearinghouseState' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/balances' },
    response: accountsSpotHoldingsResponse,
  },
  {
    id: 'markets.spotPairs',
    method: 'GET',
    path: '/desk/v1/markets/spot-pairs',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:spotMeta' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/markets' },
    response: marketsSpotPairsResponse,
  },
  {
    id: 'telemetry.ids',
    method: 'GET',
    path: '/desk/v1/telemetry/ids',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'telemetry', note: 'third-party analytics ids' },
    mapping: { label: 'none', reason: 'telemetry' },
    response: null,
  },
  {
    id: 'watchlists.list',
    method: 'GET',
    path: '/desk/v1/watchlists',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences.watchlistsFor' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.watchlists)' },
    response: watchlistsListResponse,
  },
  {
    id: 'watchlists.items',
    method: 'GET',
    path: '/desk/v1/watchlists/items',
    params: [],
    query: ['watchlistId'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences.watchlistsFor' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.watchlists) + GET /api/v1/venue/tickers' },
    response: watchlistsItemsResponse,
  },
  {
    id: 'watchlists.listItems',
    method: 'GET',
    path: '/desk/v1/watchlists/{watchlistId}/items',
    params: ['watchlistId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences.watchlistsFor' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.watchlists)' },
    response: watchlistsListItemsResponse,
  },
  {
    id: 'desk.killswitches',
    method: 'GET',
    path: '/desk/v1/desk/killswitches',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'vendor-internal', note: "the recording's remote feature switches" },
    mapping: { label: 'none', reason: 'vendor-internal' },
    response: null,
  },
  {
    id: 'accounts.derivativesBuyingPower',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/buying-power/derivatives',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/account-summary' },
    response: accountsDerivativesBuyingPowerResponse,
  },
  {
    id: 'desk.uxFlags',
    method: 'GET',
    path: '/desk/v1/desk/ux-flags',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'vendor-internal', note: "the recording's onboarding flags" },
    mapping: { label: 'none', reason: 'vendor-internal' },
    response: null,
  },
  {
    id: 'desk.linkGroups',
    method: 'GET',
    path: '/desk/v1/desk/link-groups',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.layouts (link context)' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.layouts)' },
    response: deskLinkGroupsResponse,
  },
  {
    id: 'desk.layouts',
    method: 'GET',
    path: '/desk/v1/desk/layouts',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.layouts' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.layouts)' },
    response: deskLayoutsResponse,
  },
  {
    id: 'desk.layout',
    method: 'GET',
    path: '/desk/v1/desk/layouts/{layoutId}',
    params: ['layoutId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.layouts' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.layouts)' },
    response: deskLayoutResponse,
  },
  {
    id: 'desk.settings',
    method: 'GET',
    path: '/desk/v1/desk/settings',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.settings' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.settings)' },
    response: deskSettingsResponse,
  },
  {
    id: 'desk.widgets',
    method: 'GET',
    path: '/desk/v1/desk/widget-settings',
    params: [],
    query: ['widgets'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.settings (table sorts)' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.settings)' },
    response: deskWidgetsResponse,
  },
  {
    id: 'desk.chartSettings',
    method: 'GET',
    path: '/desk/v1/desk/widget-types/chart/settings',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:trade.desk.settings chart look and switches' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.settings)' },
    response: deskChartSettingsResponse,
  },
  {
    id: 'desk.ladderSettings',
    method: 'GET',
    path: '/desk/v1/desk/widget-types/ladder/settings',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.settings (order defaults)' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.settings)' },
    response: deskLadderSettingsResponse,
  },
  {
    id: 'charts.comparisons',
    method: 'GET',
    path: '/desk/v1/charts/comparisons',
    params: [],
    query: ['widget'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:trade.desk.settings comparisons' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.settings)' },
    response: chartsComparisonsResponse,
  },
  {
    id: 'charts.drawings',
    method: 'GET',
    path: '/desk/v1/charts/drawings',
    params: [],
    query: ['marketId', 'marketKind', 'widget'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:trade.desk.settings drawings' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.settings)' },
    response: chartsDrawingsResponse,
  },
  {
    id: 'markets.instruments',
    method: 'GET',
    path: '/desk/v1/markets/instruments',
    params: [],
    query: ['activeOnly', 'markets'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:meta' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/markets' },
    response: marketsInstrumentsResponse,
  },
  {
    id: 'markets.shortAvailability',
    method: 'GET',
    path: '/desk/v1/markets/{marketId}/short-availability',
    params: ['marketId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'stock borrow fee and inventory; perps short freely' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'desk.experiment',
    method: 'GET',
    path: '/desk/v1/desk/experiments/{experimentId}',
    params: ['experimentId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'vendor-internal', note: "the recording's A/B experiments" },
    mapping: { label: 'none', reason: 'vendor-internal' },
    response: null,
  },
  {
    id: 'accounts.marginEligibility',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/margin-eligibility',
    params: ['accountId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'stock margin upgrade' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: null,
  },
  {
    id: 'accounts.marginUpgradeRestrictions',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/margin-upgrade-restrictions',
    params: ['accountId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'stock margin upgrade; recorded only as a 400' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: null,
  },
  {
    id: 'markets.earnings',
    method: 'GET',
    path: '/desk/v1/markets/earnings',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'company earnings' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'markets.shortSaleRestriction',
    method: 'GET',
    path: '/desk/v1/markets/short-sale-restriction',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'short-sale restriction rule' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'markets.stats',
    method: 'GET',
    path: '/desk/v1/markets/{marketId}/stats',
    params: ['marketId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:metaAndAssetCtxs' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/tickers + GET /api/v1/venue/chart-candles' },
    response: marketsStatsResponse,
  },
  {
    id: 'options.quotes',
    method: 'GET',
    path: '/desk/v1/options/quotes',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'options.chainStats',
    method: 'GET',
    path: '/desk/v1/options/chains/{chainId}/stats',
    params: ['chainId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'markets.quotes',
    method: 'GET',
    path: '/desk/v1/markets/quotes',
    params: [],
    query: ['symbols'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: "svc-trade:venue tickers (GET /venue/tickers: the venue's book and tape, read by svc-trade)" },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/tickers + GET /api/v1/venue/market-states' },
    response: marketsQuotesResponse,
  },
  {
    id: 'markets.streamTicket',
    method: 'GET',
    path: '/desk/v1/markets/stream-ticket',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'auth', note: 'our market stream is public and needs no per-session token' },
    mapping: { label: 'none', reason: 'auth' },
    response: null,
  },
  {
    id: 'markets.hours',
    method: 'GET',
    path: '/desk/v1/markets/{marketId}/hours/{date}',
    params: ['marketId', 'date'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'ours: the venue trades continuously' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/market-states' },
    response: marketsHoursResponse,
  },
  {
    id: 'alerts.history',
    method: 'GET',
    path: '/desk/v1/alerts/history',
    params: [],
    query: ['limit'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-notify:alerts' },
    mapping: { label: 'ours', call: 'tRPC svc-notify notify.alertTriggers' },
    response: alertsHistoryResponse,
  },
  {
    id: 'alerts.list',
    method: 'GET',
    path: '/desk/v1/alerts',
    params: [],
    query: ['marketKind', 'marketId'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-notify:alerts' },
    mapping: { label: 'ours', call: 'tRPC svc-notify notify.alerts' },
    response: alertsListResponse,
  },
  {
    id: 'notices.stack',
    method: 'GET',
    path: '/desk/v1/notices',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-notify:notices' },
    mapping: { label: 'ours', call: 'tRPC svc-notify notify.notices' },
    response: noticesStackResponse,
  },
  {
    id: 'options.rateIntervals',
    method: 'GET',
    path: '/desk/v1/options/rate-intervals',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options pricing inputs for listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'options.chains',
    method: 'GET',
    path: '/desk/v1/options/chains',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'options.instruments',
    method: 'GET',
    path: '/desk/v1/options/instruments',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'options.settings',
    method: 'GET',
    path: '/desk/v1/options/settings/{accountId}',
    params: ['accountId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'options.orders',
    method: 'GET',
    path: '/desk/v1/options/orders',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks; recorded empty' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'options.positions',
    method: 'GET',
    path: '/desk/v1/options/positions',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks; recorded empty' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'options.upgradePrompt',
    method: 'GET',
    path: '/desk/v1/options/upgrade-prompt',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'options-level upgrade prompt' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: null,
  },
  {
    id: 'orders.preflight',
    method: 'GET',
    path: '/desk/v1/orders/preflight',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: "stock order checks; our check before an order is sent is svc-trade's own" },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'portfolio.chart',
    method: 'GET',
    path: '/desk/v1/portfolio/{accountId}/chart',
    params: ['accountId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: 'a styled chart document; our portfolio history is typed in portfolio.summary' },
    mapping: { label: 'none', reason: 'not-offered' },
    response: null,
  },
  {
    id: 'portfolio.summary',
    method: 'GET',
    path: '/desk/v1/portfolio/summary',
    params: [],
    query: ['address', 'periods'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:portfolio + clearinghouseState' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/account-summary + GET /api/v1/venue/account-history' },
    response: portfolioSummaryResponse,
  },
  {
    id: 'positions.list',
    method: 'GET',
    path: '/desk/v1/positions',
    params: [],
    query: ['address', 'nonZeroOnly'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/positions' },
    response: positionsListResponse,
  },
  {
    id: 'positions.get',
    method: 'GET',
    path: '/desk/v1/positions/{accountId}/{marketId}',
    params: ['accountId', 'marketId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/positions' },
    response: positionsGetResponse,
  },
  {
    id: 'orders.buyingPowerImpact',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/buying-power/impact',
    params: ['accountId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'recorded empty; stock margin impact' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: null,
  },
  {
    id: 'accounts.intradayBuyingPower',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/buying-power/intraday',
    params: ['accountId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'pattern-day-trader state' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: null,
  },
  {
    id: 'social.member',
    method: 'GET',
    path: '/desk/v1/social/member',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'social', note: 'social trading is not offered' },
    mapping: { label: 'none', reason: 'social' },
    response: null,
  },
  {
    id: 'social.profile',
    method: 'GET',
    path: '/desk/v1/social/profile',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'social', note: 'social trading is not offered' },
    mapping: { label: 'none', reason: 'social' },
    response: null,
  },
  {
    id: 'account.subscriptions',
    method: 'GET',
    path: '/desk/v1/account/subscriptions',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: 'paid membership' },
    mapping: { label: 'none', reason: 'not-offered' },
    response: null,
  },
  {
    id: 'account.user',
    method: 'GET',
    path: '/desk/v1/account/user',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:me' },
    mapping: { label: 'ours', call: 'tRPC svc-identity profile.get' },
    response: accountUserResponse,
  },
  {
    id: 'account.address',
    method: 'GET',
    path: '/desk/v1/account/address',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'auth', note: 'residential address is held by identity verification, never served to the desk' },
    mapping: { label: 'none', reason: 'auth' },
    response: null,
  },
  {
    id: 'orders.recent',
    method: 'GET',
    path: '/desk/v1/orders/recent',
    params: [],
    query: ['address'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:frontendOpenOrders + historicalOrders' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/orders/open + GET /api/v1/venue/orders/history' },
    response: ordersRecentResponse,
  },
  {
    id: 'desk.updateSettings',
    method: 'PATCH',
    path: '/desk/v1/desk/settings',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.settings (write)' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.set (trade.desk.settings)' },
    response: deskUpdateSettingsResponse,
    write: true,
  },
  {
    id: 'desk.updateWidgetSettings',
    method: 'PATCH',
    path: '/desk/v1/desk/widget-settings',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.settings (write)' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.set (trade.desk.settings)' },
    response: deskUpdateWidgetSettingsResponse,
    write: true,
  },
] as const satisfies readonly DeskRoute[];

/** Reads the design recorded but does not list among the 75 (the scanner needs four), in our names: outside the 75. */
export const DESK_ROUTES_OUTSIDE_75 = [
  {
    id: 'scanner.scans',
    method: 'GET',
    path: '/desk/v1/scanner/scans',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:trade.screens' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.screens)' },
    response: scannerScansResponse,
  },
  {
    id: 'scanner.results',
    method: 'GET',
    path: '/desk/v1/scanner/{scanId}/results',
    params: ['scanId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:trade.screens' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.screens) + GET /api/v1/venue/tickers' },
    response: scannerResultsResponse,
  },
  {
    id: 'scanner.presets',
    method: 'GET',
    path: '/desk/v1/scanner/presets',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: "the screener's presets are its own client list" },
    mapping: { label: 'none', reason: 'not-offered' },
    response: null,
  },
  {
    id: 'scanner.filterSpecs',
    method: 'GET',
    path: '/desk/v1/scanner/filter-specs',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: "the screener's filters are its own client list" },
    mapping: { label: 'none', reason: 'not-offered' },
    response: null,
  },
  {
    id: 'markets.halts',
    method: 'GET',
    path: '/desk/v1/markets/halts',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-trade:venue market-states.status' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/market-states' },
    response: null,
  },
  {
    id: 'news.instrumentFeed',
    method: 'GET',
    path: '/desk/v1/news/{marketId}',
    params: ['marketId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: 'no news feed in our back end' },
    mapping: { label: 'none', reason: 'not-offered' },
    response: null,
  },
  {
    id: 'markets.warnings',
    method: 'GET',
    path: '/desk/v1/markets/{marketId}/warnings',
    params: ['marketId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'stock-listing warnings' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'orders.expiry',
    method: 'GET',
    path: '/desk/v1/orders/expiry',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: 'our good-till-cancelled orders do not expire' },
    mapping: { label: 'none', reason: 'not-offered' },
    response: null,
  },
  {
    id: 'options.aggregatePositions',
    method: 'GET',
    path: '/desk/v1/options/positions/aggregated',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks; recorded empty' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'options.strategyPositions',
    method: 'GET',
    path: '/desk/v1/options/positions/strategies',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks; recorded empty' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: null,
  },
  {
    id: 'account.assistantAgreement',
    method: 'GET',
    path: '/desk/v1/account/assistant-agreement',
    params: [],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: 'no assistant digest to agree to' },
    mapping: { label: 'none', reason: 'not-offered' },
    response: null,
  },
] as const satisfies readonly DeskRoute[];

/** The recording's routes and where each went: 92 = 75 listed + 11 outside + 3 telemetry writes + 3 excluded. */
export const DESK_INVENTORY = { listed: 75, outside: 11, telemetry: 3, excluded: 3, recorded: 92 } as const;

/** Recorded calls that are not the desk's: no contract. */
export const DESK_EXCLUDED = [
  { reason: "the design's stand-in server's own route, not a recorded app call" },
  { reason: "the design's stand-in server's own route, not a recorded app call" },
  { reason: 'a version probe on the page host, which api-endpoints.json excludes (page documents and version probe)' },
] as const;

/** The five writes the design records, by our id; each is designed in desk-api-writes.ts. */
export const DESK_WRITE_IDS = [
  'telemetry.logEvents',
  'telemetry.uiEvents',
  'desk.updateSettings',
  'desk.updateWidgetSettings',
  'telemetry.traces',
] as const;
