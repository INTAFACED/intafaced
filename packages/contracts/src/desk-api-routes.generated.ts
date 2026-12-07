// GENERATED from the desk design's recorded routes and specs (design commit 61e38e1) by the
// private contract generator. Do not edit by hand: change the route table and generate again.

import { z } from 'zod';
import { absent, decimal, isoDate, isoDateTime, sourced, type DeskRoute } from './desk-api-kit.js';

/** GET /desk/v1/accounts */
export const accountsListResponse = z
  .object({
    next: absent('brokerage-account', 'null'),
    previous: absent('brokerage-account', 'null'),
    results: z.array(
      z
        .object({
          url: absent('brokerage-account', 'url'),
          portfolioCash: absent('brokerage-account', 'decimal'),
          canDowngradeToCash: absent('brokerage-account', 'url'),
          user: absent('brokerage-account', 'string'),
          accountNumber: sourced(z.string(), 'hyperliquid:user address'),
          type: absent('brokerage-account', 'string'),
          brokerageAccountType: absent('brokerage-account', 'string'),
          createdAt: absent('brokerage-account', 'datetime'),
          updatedAt: absent('brokerage-account', 'datetime'),
          deactivated: absent('brokerage-account', 'bool'),
          depositHalted: absent('brokerage-account', 'bool'),
          withdrawalHalted: absent('brokerage-account', 'bool'),
          onlyPositionClosingTrades: absent('brokerage-account', 'bool'),
          buyingPower: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
          overnightBuyingPower: absent('brokerage-account', 'decimal'),
          cashAvailableForWithdrawal: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
          cashAvailableForWithdrawalWithoutMargin: absent('brokerage-account', 'decimal'),
          cash: sourced(decimal, 'hyperliquid:spotClearinghouseState.balances[USDC].total'),
          amountEligibleForDepositCancellation: absent('brokerage-account', 'decimal'),
          cashHeldForOrders: sourced(decimal, 'hyperliquid:spotClearinghouseState.balances[USDC].hold'),
          unclearedDeposits: absent('brokerage-account', 'decimal'),
          specialMemorandumAccount: absent('brokerage-account', 'string'),
          specialMemorandumHeldForOrders: absent('brokerage-account', 'string'),
          unsettledFunds: absent('brokerage-account', 'decimal'),
          unsettledDebit: absent('brokerage-account', 'decimal'),
          cryptoBuyingPower: sourced(decimal, 'hyperliquid:spotClearinghouseState.balances[USDC].total-hold'),
          maxAchEarlyAccessAmount: absent('brokerage-account', 'decimal'),
          cashBalances: absent('brokerage-account', 'null'),
          marginBalances: z
            .object({
              specialMemorandumAccount: absent('brokerage-account', 'string'),
              dayTradeBuyingPowerHeldForOrders: absent('brokerage-account', 'string'),
              startOfDayDtbp: absent('brokerage-account', 'decimal'),
              overnightBuyingPowerHeldForOrders: absent('brokerage-account', 'string'),
              leverageEnabled: absent('brokerage-account', 'bool'),
              intradayLeverageEnabled: absent('brokerage-account', 'bool'),
              unsettledFunds: absent('brokerage-account', 'decimal'),
              unsettledDebit: absent('brokerage-account', 'decimal'),
              cashHeldForCryptoOrders: absent('brokerage-account', 'string'),
              cashHeldForDividends: absent('brokerage-account', 'string'),
              cashHeldForRestrictions: absent('brokerage-account', 'string'),
              cashHeldForOptionsCollateral: absent('brokerage-account', 'decimal'),
              cashHeldForOrders: absent('brokerage-account', 'decimal'),
              eligibleDepositAsInstant: absent('brokerage-account', 'decimal'),
              instantUsed: absent('brokerage-account', 'decimal'),
              outstandingInterest: absent('brokerage-account', 'decimal'),
              pendingDebitCardDebits: absent('brokerage-account', 'decimal'),
              settledAmountBorrowed: absent('brokerage-account', 'string'),
              shortCash: absent('brokerage-account', 'decimal'),
              shortCashHeld: absent('brokerage-account', 'decimal'),
              shortUnsettledDebit: absent('brokerage-account', 'decimal'),
              shortUnsettledCredit: absent('brokerage-account', 'decimal'),
              unclearedDeposits: absent('brokerage-account', 'decimal'),
              cash: absent('brokerage-account', 'decimal'),
              cashHeldForLedgerRestrictions: absent('brokerage-account', 'string'),
              cashAvailableForWithdrawal: absent('brokerage-account', 'decimal'),
              unallocatedMarginCash: absent('brokerage-account', 'decimal'),
              marginLimit: absent('brokerage-account', 'decimal'),
              cryptoBuyingPower: absent('brokerage-account', 'decimal'),
              dayTradeBuyingPower: absent('brokerage-account', 'decimal'),
              dayTradesProtection: absent('brokerage-account', 'bool'),
              startOfDayOvernightBuyingPower: absent('brokerage-account', 'decimal'),
              overnightBuyingPower: absent('brokerage-account', 'decimal'),
              overnightRatio: absent('brokerage-account', 'decimal'),
              dayTradeRatio: absent('brokerage-account', 'decimal'),
              markedPatternDayTraderDate: absent('brokerage-account', 'null'),
              patternDayTraderExpiryDate: absent('brokerage-account', 'null'),
              createdAt: absent('brokerage-account', 'datetime'),
              updatedAt: absent('brokerage-account', 'datetime'),
              portfolioCash: absent('brokerage-account', 'decimal'),
              premiumEquityRequirement: absent('brokerage-account', 'decimal'),
              unclearedLedgerDeposits: absent('brokerage-account', 'string'),
              cashPendingFromOptionsEvents: absent('brokerage-account', 'decimal'),
              pendingDeposit: absent('brokerage-account', 'decimal'),
              fundingHoldBalance: absent('brokerage-account', 'decimal'),
              netMovingCash: absent('brokerage-account', 'decimal'),
              marginWithdrawalLimit: absent('brokerage-account', 'null'),
              instantAllocated: absent('brokerage-account', 'string'),
              isPrimaryAccount: absent('brokerage-account', 'bool'),
              isPatternDayTraderPermanent: absent('brokerage-account', 'bool'),
            })
            .strict(),
          sweepEnabled: absent('brokerage-account', 'bool'),
          sweepEnrolled: absent('brokerage-account', 'bool'),
          instantEligibility: z
            .object({
              reason: absent('brokerage-account', 'string'),
              reinstatementDate: absent('brokerage-account', 'null'),
              reversal: absent('brokerage-account', 'null'),
              state: absent('brokerage-account', 'string'),
              updatedAt: absent('brokerage-account', 'null'),
              additionalDepositNeeded: absent('brokerage-account', 'decimal'),
              complianceContactEmail: absent('brokerage-account', 'null'),
              createdAt: absent('brokerage-account', 'datetime'),
              createdBy: absent('brokerage-account', 'null'),
            })
            .strict(),
          optionLevel: absent('brokerage-account', 'string'),
          userOptionLevel: absent('brokerage-account', 'null'),
          effectiveOptionLevel: absent('brokerage-account', 'string'),
          isProTrader: absent('brokerage-account', 'bool'),
          isPremierAccount: absent('brokerage-account', 'bool'),
          clearingAccountNumber: absent('brokerage-account', 'int'),
          state: absent('brokerage-account', 'string'),
          activeSubscriptionId: absent('brokerage-account', 'null'),
          locked: absent('brokerage-account', 'bool'),
          permanentlyDeactivated: absent('brokerage-account', 'bool'),
          ipoProgramRestricted: absent('brokerage-account', 'bool'),
          ipoProgramRestrictedReason: absent('brokerage-account', 'null'),
          receivedAchDebitLocked: absent('brokerage-account', 'bool'),
          dividendReinvestEnabled: absent('brokerage-account', 'bool'),
          eligibleForFractionals: absent('brokerage-account', 'bool'),
          eligibleForDividendReinvest: absent('brokerage-account', 'bool'),
          eligibleForCashOperations: absent('brokerage-account', 'bool'),
          cashOperationsEnabled: absent('brokerage-account', 'bool'),
          optionTradingOnExpirationEnabled: absent('brokerage-account', 'bool'),
          cashHeldForOptionsCollateral: absent('brokerage-account', 'decimal'),
          fractionalPositionClosingOnly: absent('brokerage-account', 'bool'),
          userId: absent('brokerage-account', 'uuid'),
          equityTradingLock: absent('brokerage-account', 'string'),
          optionTradingLock: absent('brokerage-account', 'string'),
          disableAdt: absent('brokerage-account', 'bool'),
          managementType: absent('brokerage-account', 'string'),
          advisoryAccountVariant: absent('brokerage-account', 'null'),
          dynamicInstantLimit: absent('brokerage-account', 'decimal'),
          affiliate: absent('brokerage-account', 'string'),
          secondTradeSuitabilityCompleted: absent('brokerage-account', 'bool'),
          hasFuturesAccount: absent('brokerage-account', 'bool'),
          isDefault: absent('brokerage-account', 'bool'),
          carValidUntil: absent('brokerage-account', 'datetime'),
          nickname: absent('brokerage-account', 'string'),
          refId: absent('brokerage-account', 'uuid'),
          isOriginal: absent('brokerage-account', 'bool'),
          isLimitedMargin: absent('brokerage-account', 'bool'),
          userRealInstantLimit: absent('brokerage-account', 'decimal'),
          userDynamicInstantLimit: absent('brokerage-account', 'decimal'),
          cashAvailableTradingOnly: absent('brokerage-account', 'bool'),
          cashAvailableTradingOnlyExpiryDate: absent('brokerage-account', 'null'),
          agenticAllowed: absent('brokerage-account', 'bool'),
          agenticAudience: absent('brokerage-account', 'string'),
          isPendingOwnershipTransition: absent('brokerage-account', 'null'),
          groupId: absent('brokerage-account', 'null'),
          groupType: absent('brokerage-account', 'null'),
          groupTaxType: absent('brokerage-account', 'null'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/accounts/{accountId}/buying-power/breakdown */
export const accountsBuyingPowerBreakdownResponse = z
  .object({
    buyingPower: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
    unleveragedBuyingPower: absent('brokerage-account', 'decimal'),
    case: absent('brokerage-account', 'string'),
    intradayBuyingPower: absent('brokerage-account', 'null'),
    offIntradayBuyingPower: absent('brokerage-account', 'null'),
    optionsBuyingPower: absent('brokerage-account', 'decimal'),
    breakdown: z.array(
      z
        .object({
          title: absent('brokerage-account', 'string'),
          value: absent('brokerage-account', 'decimal'),
          category: absent('brokerage-account', 'string'),
          nativeValue: z
            .object({
              amount: absent('brokerage-account', 'decimal'),
              currencyCode: absent('brokerage-account', 'string'),
            })
            .strict(),
        })
        .strict(),
    ),
    explanation: absent('brokerage-account', 'null'),
    activeSubscription: absent('brokerage-account', 'null'),
    accountType: absent('brokerage-account', 'string'),
    leverageEnabled: sourced(z.boolean(), 'hyperliquid:activeAssetData.leverage (cross margin is always on)'),
    deficit: absent('brokerage-account', 'decimal'),
    intradayDeficit: absent('brokerage-account', 'decimal'),
    heldDeposits: absent('brokerage-account', 'decimal'),
    leverageEnabledWithoutMarginLimit: absent('brokerage-account', 'bool'),
    accountNumber: sourced(z.string(), 'hyperliquid:user address'),
    displayCurrency: absent('brokerage-account', 'string'),
  })
  .strict();

/** GET /desk/v1/accounts/{accountId}/buying-power/cash */
export const accountsCashBuyingPowerResponse = z
  .object({
    accountNumber: sourced(z.string(), 'hyperliquid:user address'),
    currencyCode: sourced(z.string(), 'hyperliquid:collateral token (USDC)'),
    buyingPower: z
      .object({
        amount: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
        currencyCode: sourced(z.string(), 'hyperliquid:collateral token (USDC)'),
      })
      .strict(),
    primaryExecutedBp: z
      .object({
        amount: absent('brokerage-account', 'decimal'),
        currencyCode: absent('brokerage-account', 'string'),
      })
      .strict(),
    aggregatedBuyingPower: z
      .object({
        amount: absent('brokerage-account', 'decimal'),
        currencyCode: absent('brokerage-account', 'string'),
      })
      .strict(),
    withdrawalPower: sourced(z.unknown(), 'hyperliquid:clearinghouseState.withdrawable'),
    rewardLocked: absent('brokerage-account', 'null'),
    pendingWithdrawalsAmount: absent('brokerage-account', 'null'),
    aggregatedPendingWithdrawalsAmount: absent('brokerage-account', 'null'),
    pendingOrdersAmount: absent('brokerage-account', 'null'),
    aggregatedPendingOrdersAmount: absent('brokerage-account', 'null'),
    pendingCryptoOrdersAmount: absent('brokerage-account', 'null'),
    aggregatedPendingCryptoOrdersAmount: absent('brokerage-account', 'null'),
    pendingTokenizedStockOrdersAmount: absent('brokerage-account', 'null'),
    totalBalance: sourced(z.unknown(), 'hyperliquid:clearinghouseState.marginSummary.accountValue'),
    aggregatedTotalBalance: absent('brokerage-account', 'null'),
    estimatedPendingFunds: absent('brokerage-account', 'null'),
    aggregatedEstimatedPendingFunds: absent('brokerage-account', 'null'),
    estimatedUnsettledPerpetualFundsInUsd: absent('brokerage-account', 'null'),
    estimatedUnsettledPerpetualFunds: absent('brokerage-account', 'null'),
    exchangeRateToUsd: absent('brokerage-account', 'null'),
    pendingInstantCreditsAmount: absent('brokerage-account', 'null'),
  })
  .strict();

/** GET /desk/v1/accounts/{accountId}/buying-power/options — not served: equities-only (options on listed stocks) */
export const accountsOptionsBuyingPowerResponse = z
  .object({
    accountNumber: absent('equities-only', 'string'),
    buyingPower: z
      .object({
        amount: absent('equities-only', 'decimal'),
        currencyCode: absent('equities-only', 'string'),
      })
      .strict(),
    orderToReplaceId: absent('equities-only', 'null'),
    offIntradayOptionsBuyingPower: z
      .object({
        amount: absent('equities-only', 'decimal'),
        currencyCode: absent('equities-only', 'string'),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/notices/banners */
export const noticesBannersResponse = z
  .object({
    infoBanners: sourced(z.array(z.unknown()), 'svc-notify:notices (banner surface)'),
  })
  .strict();

/** GET /desk/v1/notices/sheet */
export const noticesSheetResponse = z
  .object({
    alertSheet: sourced(z.unknown(), 'svc-notify:notices (sheet surface)'),
  })
  .strict();

/** GET /desk/v1/listed-futures/contracts — not served: listed-futures (exchange-listed dated futures; our perps have no expiry) */
export const listedFuturesContractsResponse = z
  .object({
    results: z.array(
      z
        .object({
          id: absent('listed-futures', 'string'),
          productId: absent('listed-futures', 'string'),
          symbol: absent('listed-futures', 'string'),
          displaySymbol: absent('listed-futures', 'string'),
          description: absent('listed-futures', 'string'),
          multiplier: absent('listed-futures', 'string'),
          expirationMmy: absent('listed-futures', 'string'),
          expiration: absent('listed-futures', 'string'),
          tradability: absent('listed-futures', 'string'),
          state: absent('listed-futures', 'string'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/listed-futures/margin — not served: listed-futures (no stored body; exchange-listed futures) */
export const listedFuturesMarginRequirementResponse = absent('listed-futures', 'body');

/** GET /desk/v1/listed-futures/products — not served: listed-futures (exchange-listed futures products) */
export const listedFuturesProductsResponse = z
  .object({
    results: z.array(
      z
        .object({
          id: absent('listed-futures', 'uuid'),
          combinedCommodityId: absent('listed-futures', 'uuid'),
          symbol: absent('listed-futures', 'string'),
          displaySymbol: absent('listed-futures', 'string'),
          description: absent('listed-futures', 'string'),
          country: absent('listed-futures', 'string'),
          exchange: absent('listed-futures', 'string'),
          currency: absent('listed-futures', 'string'),
          futureSubType: absent('listed-futures', 'string'),
          underlyingAsset: absent('listed-futures', 'string'),
          delivery: absent('listed-futures', 'string'),
          isStandardized: absent('listed-futures', 'bool'),
          priceIncrements: absent('listed-futures', 'string'),
          activeFuturesContractId: absent('listed-futures', 'uuid'),
          longDescription: absent('listed-futures', 'string'),
          simpleName: absent('listed-futures', 'string'),
          tradingHoursInfo: z
            .object({
              tooltipMarkdown: absent('listed-futures', 'string'),
              variables: z.array(
                z
                  .object({
                    name: absent('listed-futures', 'string'),
                    layout: absent('listed-futures', 'string'),
                    time: absent('listed-futures', 'datetime'),
                  })
                  .strict(),
              ),
              location: absent('listed-futures', 'string'),
            })
            .strict(),
          settlementStartTime: absent('listed-futures', 'string'),
          searchRank: absent('listed-futures', 'int'),
          acdProductGroup: absent('listed-futures', 'string'),
          isContinuousTrading: absent('listed-futures', 'bool').optional(),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/listed-futures/{productId}/sessions/{date} — not served: listed-futures (no stored body; perps trade continuously) */
export const listedFuturesSessionsResponse = absent('listed-futures', 'body');

/** GET /desk/v1/charts/indicator-groups — not served: not-offered (indicator scripts are the recording's; our chart computes its own indicators client-side) */
export const chartsIndicatorGroupsResponse = z
  .object({
    indicatorGroups: z.array(
      z
        .object({
          id: absent('not-offered', 'uuid'),
          name: absent('not-offered', 'string'),
          indicators: z.array(
            z
              .object({
                baseIndicator: z
                  .object({
                    id: absent('not-offered', 'uuid'),
                    name: absent('not-offered', 'string'),
                    script: absent('not-offered', 'string'),
                    defaultRenderConfig: absent('not-offered', 'string'),
                    defaultInputParameters: z.array(
                      z
                        .object({
                          name: absent('not-offered', 'string'),
                          value: absent('not-offered', 'string'),
                          type: absent('not-offered', 'string'),
                          requiresFutureCalculation: absent('not-offered', 'bool'),
                          requiresPastCalculation: absent('not-offered', 'bool'),
                          visible: absent('not-offered', 'bool'),
                          labelParam: absent('not-offered', 'bool'),
                          options: z.array(absent('not-offered', 'string')),
                          minValue: absent('not-offered', 'num').optional(),
                          maxValue: absent('not-offered', 'num').optional(),
                          precision: absent('not-offered', 'int').optional(),
                          step: absent('not-offered', 'num').optional(),
                        })
                        .strict(),
                    ),
                    type: absent('not-offered', 'string'),
                    predefinedIndicatorType: absent('not-offered', 'string'),
                    odinConversationId: absent('not-offered', 'string'),
                    odinMessageId: absent('not-offered', 'string'),
                    isActive: absent('not-offered', 'bool'),
                  })
                  .strict(),
                id: absent('not-offered', 'uuid'),
                renderConfig: absent('not-offered', 'string'),
                inputParameters: z.array(
                  z
                    .object({
                      name: absent('not-offered', 'string'),
                      value: absent('not-offered', 'string'),
                      type: absent('not-offered', 'string'),
                      requiresFutureCalculation: absent('not-offered', 'bool'),
                      requiresPastCalculation: absent('not-offered', 'bool'),
                      minValue: absent('not-offered', 'num').optional(),
                      maxValue: absent('not-offered', 'num').optional(),
                      precision: absent('not-offered', 'int').optional(),
                      visible: absent('not-offered', 'bool'),
                      labelParam: absent('not-offered', 'bool'),
                      options: absent('not-offered', 'list'),
                      step: absent('not-offered', 'num').optional(),
                    })
                    .strict(),
                ),
                visible: absent('not-offered', 'bool'),
                minimized: absent('not-offered', 'bool'),
              })
              .strict(),
          ),
          type: absent('not-offered', 'string'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/accounts/derivatives-flags */
export const accountsDerivativesFlagsResponse = z
  .object({
    hasFuturesPosition: sourced(z.boolean(), 'hyperliquid:clearinghouseState.assetPositions (non-empty)'),
    hasEventContractPosition: absent('listed-futures', 'bool'),
  })
  .strict();

/** GET /desk/v1/desk/feed-config — not served: live-feed (names the recording's market-data vendors per asset class; our feed is the venue's) */
export const deskFeedConfigResponse = z
  .object({
    marketdataConfig: z
      .object({
        equityMarketdataSource: absent('live-feed', 'string'),
        optionMarketdataSource: absent('live-feed', 'string'),
        cryptoMarketdataSource: absent('live-feed', 'string'),
        indexMarketdataSource: absent('live-feed', 'string'),
        equityInstrumentSourceOverrides: z.object({}).strict(),
        cryptoInstrumentSourceOverrides: z.record(z.string(), absent('live-feed', 'string')),
        indexInstrumentSourceOverrides: z.object({}).strict(),
        mdRelayLoggingSamplingPercentage: absent('live-feed', 'int'),
        mdRelayLoggingUserPercentage: absent('live-feed', 'int'),
        futuresMarketdataSource: absent('live-feed', 'string'),
        futuresInstrumentSourceOverrides: z.object({}).strict(),
        streamUnsubscribeTimeoutVariableMs: absent('live-feed', 'int'),
        streamLowDeviceTierConflationTimeSeconds: absent('live-feed', 'int'),
        streamLowDeviceTierGreekAndConfigConflationTimeSeconds: absent('live-feed', 'int'),
        equityOrderBookL2OverrideInstrumentIds: absent('live-feed', 'list'),
        perpetualMarketdataSource: absent('live-feed', 'string'),
        perpetualInstrumentSourceOverrides: z.object({}).strict(),
      })
      .strict(),
    killSwitches: z
      .object({
        optionAnalyzerDisabled: absent('live-feed', 'bool'),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/desk/performance-config — not served: vendor-internal (client tuning constant) */
export const deskPerformanceConfigResponse = z
  .object({
    tableLoadAndResponseTimeDebounceMs: absent('vendor-internal', 'int'),
  })
  .strict();

/** GET /desk/v1/desk/refresh — not served: vendor-internal (forced-reload signal of the recording's deploys) */
export const deskRefreshResponse = z
  .object({
    action: absent('vendor-internal', 'string'),
    reason: absent('vendor-internal', 'string'),
  })
  .strict();

/** GET /desk/v1/accounts/ledger — not served: brokerage-account (clearing-book account list) */
export const accountsLedgerAccountsResponse = z
  .object({
    results: absent('brokerage-account', 'list'),
  })
  .strict();

/** GET /desk/v1/accounts/{accountId}/positions/aggregated — not served: unrecorded (no stored body) */
export const accountsAggregatedPositionsResponse = absent('unrecorded', 'body');

/** GET /desk/v1/accounts/{accountId}/cost-basis — not served: unrecorded (no stored body) */
export const accountsCostBasisResponse = absent('unrecorded', 'body');

/** GET /desk/v1/accounts/{accountId}/futures-eligibility — not served: listed-futures (eligibility for exchange-listed futures) */
export const accountsFuturesEligibilityResponse = z
  .object({
    status: absent('listed-futures', 'string'),
  })
  .strict();

/** GET /desk/v1/accounts/spot-holdings */
export const accountsSpotHoldingsResponse = z
  .object({
    results: sourced(z.array(z.unknown()), 'hyperliquid:spotClearinghouseState.balances'),
  })
  .strict();

/** GET /desk/v1/markets/spot-pairs */
export const marketsSpotPairsResponse = z
  .object({
    next: absent('not-offered', 'null'),
    previous: absent('not-offered', 'null'),
    results: z.array(
      z
        .object({
          alternateSettlementCurrencyCodes: absent('not-offered', 'list'),
          assetCurrency: z
            .object({
              brandColor: absent('not-offered', 'string'),
              code: sourced(z.string(), 'hyperliquid:spotMeta.tokens[base].name'),
              cryptoType: absent('not-offered', 'string'),
              displayCode: absent('not-offered', 'string'),
              displayOnly: absent('not-offered', 'bool'),
              id: absent('not-offered', 'uuid'),
              increment: absent('not-offered', 'decimal'),
              name: sourced(z.string(), 'hyperliquid:spotMeta.tokens[base].fullName'),
              type: absent('not-offered', 'string'),
            })
            .strict(),
          displayOnly: absent('not-offered', 'bool'),
          displaySymbol: absent('not-offered', 'string'),
          features: z.array(absent('not-offered', 'int')),
          id: sourced(z.string(), 'hyperliquid:spotMeta.universe[].index'),
          isStablecoin: absent('not-offered', 'bool'),
          marketOrdersOnly: absent('not-offered', 'bool'),
          maxOrderSize: absent('not-offered', 'decimal'),
          minFeeOrderQuoteAmount: absent('not-offered', 'decimal'),
          minOrderPriceIncrement: absent('not-offered', 'decimal'),
          minOrderQuantityIncrement: sourced(decimal, 'hyperliquid:spotMeta.tokens[base].szDecimals'),
          minOrderQuoteAmount: absent('not-offered', 'decimal'),
          minOrderSize: absent('not-offered', 'decimal'),
          name: sourced(z.string(), 'hyperliquid:spotMeta.universe[].name'),
          walletUpsellState: absent('not-offered', 'string').optional(),
          orderBookDefaultZoomIndex: absent('not-offered', 'int'),
          orderBookMinTickSize: absent('not-offered', 'decimal'),
          orderBookStartingBinSize: absent('not-offered', 'decimal'),
          orderBookZoomMultipliers: z.array(absent('not-offered', 'decimal')),
          priceStepperIncrement: absent('not-offered', 'decimal'),
          quantityStepperIncrement: absent('not-offered', 'string'),
          quoteCurrency: z
            .object({
              brandColor: absent('not-offered', 'string'),
              code: sourced(z.string(), 'hyperliquid:spotMeta.tokens[quote].name'),
              cryptoType: absent('not-offered', 'string'),
              displayCode: absent('not-offered', 'string'),
              displayOnly: absent('not-offered', 'bool'),
              id: absent('not-offered', 'uuid'),
              increment: absent('not-offered', 'decimal'),
              name: absent('not-offered', 'string'),
              type: absent('not-offered', 'string'),
            })
            .strict(),
          quoteFee: absent('not-offered', 'decimal'),
          rebate: absent('not-offered', 'decimal'),
          supportedMonetizationModels: z.array(absent('not-offered', 'string')),
          symbol: sourced(z.string(), 'hyperliquid:spotMeta.universe[].name'),
          tradability: sourced(z.string(), 'hyperliquid:spotMeta.universe[].isCanonical'),
          tradabilityByAccountType: z
            .object({
              individual: absent('not-offered', 'string'),
              iraRoth: absent('not-offered', 'string'),
              iraTraditional: absent('not-offered', 'string'),
            })
            .strict(),
          type: absent('not-offered', 'string'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/telemetry/ids — not served: telemetry (third-party analytics ids) */
export const telemetryIdsResponse = z
  .object({
    crashReporterId: absent('telemetry', 'uuid'),
    sessionReplayId: absent('telemetry', 'uuid'),
  })
  .strict();

/** GET /desk/v1/watchlists */
export const watchlistsListResponse = z
  .object({
    id: absent('not-offered', 'uuid'),
    migrated: absent('not-offered', 'bool'),
    results: z.array(
      z
        .object({
          childSortDirection: absent('not-offered', 'string'),
          childSortOrder: absent('not-offered', 'string'),
          createdAt: absent('not-offered', 'datetime'),
          displayDescription: absent('not-offered', 'string'),
          displayName: sourced(z.string(), 'svc-identity:watchlist.name'),
          id: sourced(z.string(), 'svc-identity:watchlist.id'),
          ownerType: absent('not-offered', 'string'),
          parentLists: absent('not-offered', 'list'),
          readPermission: absent('not-offered', 'string'),
          updatedAt: absent('not-offered', 'datetime'),
          allowedObjectTypes: z.array(absent('not-offered', 'string')),
          iconEmoji: absent('not-offered', 'string').optional(),
          owner: absent('not-offered', 'uuid').optional(),
          itemCount: sourced(z.number().int(), 'svc-identity:watchlist.symbols.length'),
          childInfo: z
            .object({
              childType: absent('not-offered', 'string'),
              children: absent('not-offered', 'list'),
            })
            .strict(),
          followed: absent('not-offered', 'bool'),
          defaultExpanded: absent('not-offered', 'bool'),
          relatedLists: absent('not-offered', 'list'),
          heroImages: z
            .object({
              headerMob1: absent('not-offered', 'url'),
              headerMob2: absent('not-offered', 'url'),
              headerMob3: absent('not-offered', 'url'),
              headerWeb1: absent('not-offered', 'url'),
              headerWeb2: absent('not-offered', 'url'),
              headerWeb3: absent('not-offered', 'url'),
              headerMob15: absent('not-offered', 'url'),
              headerWeb15: absent('not-offered', 'url'),
            })
            .strict()
            .nullable(),
          backgroundColor: absent('not-offered', 'string').optional(),
          backgroundColorToken: absent('not-offered', 'null').optional(),
          backgroundGradient: absent('not-offered', 'null').optional(),
          foregroundColor: absent('not-offered', 'string').optional(),
          immediatelyVisibleDisclosure: absent('not-offered', 'bool').optional(),
          markdownDisplayDescription: absent('not-offered', 'string').optional(),
          imageUrls: z
            .object({
              circle281: absent('not-offered', 'url'),
              circle282: absent('not-offered', 'url'),
              circle283: absent('not-offered', 'url'),
              circle641: absent('not-offered', 'url'),
              circle642: absent('not-offered', 'url'),
              circle643: absent('not-offered', 'url'),
              headerMob1: absent('not-offered', 'url'),
              headerMob2: absent('not-offered', 'url'),
              headerMob3: absent('not-offered', 'url'),
              headerWeb1: absent('not-offered', 'url'),
              headerWeb2: absent('not-offered', 'url'),
              headerWeb3: absent('not-offered', 'url'),
              circle2815: absent('not-offered', 'url'),
              circle6415: absent('not-offered', 'url'),
              portrait481: absent('not-offered', 'url'),
              portrait482: absent('not-offered', 'url'),
              portrait483: absent('not-offered', 'url'),
              headerMob15: absent('not-offered', 'url'),
              headerWeb15: absent('not-offered', 'url'),
              portrait4815: absent('not-offered', 'url'),
            })
            .strict()
            .optional(),
          icon: absent('not-offered', 'string').optional(),
          disclosure: z
            .object({
              attributes: absent('not-offered', 'list'),
              text: absent('not-offered', 'string'),
            })
            .strict()
            .optional(),
          collapsedDisclosure: z
            .object({
              attributes: absent('not-offered', 'list'),
              text: absent('not-offered', 'string'),
            })
            .strict()
            .optional(),
          truncated: absent('not-offered', 'bool').optional(),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/watchlists/items */
export const watchlistsItemsResponse = z
  .object({
    results: z.array(
      z
        .object({
          createdAt: absent('listed-futures', 'datetime'),
          id: absent('listed-futures', 'uuid'),
          listId: sourced(z.string(), 'svc-identity:watchlist.id'),
          objectId: absent('listed-futures', 'uuid'),
          objectType: absent('listed-futures', 'string'),
          ownerType: absent('listed-futures', 'string'),
          updatedAt: absent('listed-futures', 'datetime'),
          weight: absent('listed-futures', 'decimal'),
          openPrice: absent('listed-futures', 'null'),
          openPriceDirection: absent('listed-futures', 'null'),
          symbol: sourced(z.string(), 'svc-identity:watchlist.symbols[]'),
          futuresRanking: absent('listed-futures', 'int'),
          name: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
          activeFuturesContractId: absent('listed-futures', 'uuid'),
          futuresMarginRequirement: absent('listed-futures', 'num'),
          totalReturnPercentage: absent('listed-futures', 'null'),
          price: sourced(z.number(), 'hyperliquid:allMids'),
          bidPrice: sourced(z.number(), 'hyperliquid:l2Book.levels[0][0].px'),
          askPrice: sourced(z.number(), 'hyperliquid:l2Book.levels[1][0].px'),
          previousClose: sourced(z.number(), 'hyperliquid:metaAndAssetCtxs.prevDayPx'),
          oneDayPercentChange: sourced(z.number(), 'ours: (markPx - prevDayPx) / prevDayPx from metaAndAssetCtxs'),
        })
        .strict(),
    ),
    hasFuturesContracts: absent('listed-futures', 'bool'),
    displayName: sourced(z.string(), 'svc-identity:watchlist.name'),
    ownerType: absent('listed-futures', 'string'),
  })
  .strict();

/** GET /desk/v1/watchlists/{watchlistId}/items */
export const watchlistsListItemsResponse = z
  .object({
    results: z.array(
      z
        .object({
          id: sourced(z.string(), 'svc-identity:watchlist.symbols[]'),
          type: sourced(z.string(), 'hyperliquid:market kind (perpetual|spot)'),
          symbol: sourced(z.string(), 'svc-identity:watchlist.symbols[]'),
          name: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
          itemData: absent('not-offered', 'list'),
        })
        .strict(),
    ),
    returnedAllItems: sourced(z.boolean(), 'svc-identity:watchlist (always whole)'),
  })
  .strict();

/** GET /desk/v1/desk/killswitches — not served: vendor-internal (the recording's remote feature switches) */
export const deskKillswitchesResponse = z
  .object({
    killswitches: z.array(
      z
        .object({
          killswitchName: absent('vendor-internal', 'string'),
          value: absent('vendor-internal', 'string'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/accounts/{accountId}/buying-power/derivatives */
export const accountsDerivativesBuyingPowerResponse = z
  .object({
    buyingPower: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
    futuresBuyingPower: sourced(decimal, 'hyperliquid:clearinghouseState.withdrawable'),
    futuresEquity: sourced(decimal, 'hyperliquid:clearinghouseState.marginSummary.accountValue'),
    futuresMarginRequirement: sourced(decimal, 'hyperliquid:clearinghouseState.marginSummary.totalMarginUsed'),
    swapsBuyingPower: absent('listed-futures', 'decimal'),
    swapsTradeBalance: absent('listed-futures', 'decimal'),
    swapsMarginRequirement: absent('listed-futures', 'decimal'),
    swapsMarketValue: absent('listed-futures', 'decimal'),
    manuallyTransferableToPredict: absent('listed-futures', 'null'),
    manuallyTransferableFromPredict: absent('listed-futures', 'null'),
    manuallyTransferableToCftc307: absent('listed-futures', 'null'),
    manuallyTransferableFromCftc307: absent('listed-futures', 'null'),
    perpsTradeBalance: absent('listed-futures', 'null'),
    perpsAcdBuyingPower: absent('listed-futures', 'null'),
  })
  .strict();

/** GET /desk/v1/desk/ux-flags — not served: vendor-internal (the recording's onboarding flags) */
export const deskUxFlagsResponse = z
  .object({
    results: z.array(
      z
        .object({
          name: absent('vendor-internal', 'string'),
          value: absent('vendor-internal', 'string'),
          flagType: absent('vendor-internal', 'string'),
          createdAt: absent('vendor-internal', 'datetime'),
          updatedAt: absent('vendor-internal', 'datetime'),
          metadata: z
            .object({
              clientPlatforms: z.array(absent('vendor-internal', 'string')),
              accountNumbers: absent('vendor-internal', 'list'),
              counter: absent('vendor-internal', 'int'),
            })
            .strict(),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/desk/link-groups */
export const deskLinkGroupsResponse = z
  .object({
    linkingGroups: z.array(
      z
        .object({
          id: sourced(z.string(), 'svc-identity:trade.desk.layouts link colour'),
          isLinked: sourced(z.boolean(), 'ours: a link colour is set'),
          color: sourced(z.string(), 'svc-identity:trade.desk.layouts link colour'),
          createdBy: absent('not-offered', 'string'),
          widgetIds: z.array(sourced(z.string(), 'svc-identity:trade.desk.layouts linked widgets')),
          instrumentId: absent('not-offered', 'uuid'),
          instrumentType: sourced(z.string(), 'svc-identity:trade.desk.layouts link market kind'),
          spotlight: absent('not-offered', 'bool'),
          createdAt: absent('not-offered', 'datetime'),
          updatedAt: absent('not-offered', 'datetime'),
          isCleared: absent('not-offered', 'bool'),
          triggeringWidgetId: absent('not-offered', 'string'),
          instrumentSymbol: sourced(z.string(), 'svc-identity:trade.desk.layouts link symbol'),
          secondaryInstrumentId: absent('not-offered', 'uuid').optional(),
          secondaryInstrumentType: absent('not-offered', 'string').optional(),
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
          version: absent('not-offered', 'string'),
          name: sourced(z.string(), 'svc-identity:layout.name'),
          icon: absent('not-offered', 'string'),
          widgets: z.array(
            z
              .object({
                id: sourced(z.string(), 'svc-identity:layout widget id'),
                widgetType: sourced(z.string(), 'svc-identity:layout widget kind'),
                typeSlot: absent('not-offered', 'int'),
                position: z
                  .object({
                    x: sourced(z.number().int(), 'svc-identity:layout grid'),
                    y: sourced(z.number().int(), 'svc-identity:layout grid'),
                  })
                  .strict(),
                size: z
                  .object({
                    height: sourced(z.number().int(), 'svc-identity:layout grid'),
                    width: sourced(z.number().int(), 'svc-identity:layout grid'),
                  })
                  .strict(),
              })
              .strict(),
          ),
          activeHotkeysWidgetId: absent('not-offered', 'string'),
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
        version: absent('not-offered', 'string'),
        name: sourced(z.string(), 'svc-identity:layout.name'),
        icon: absent('not-offered', 'string'),
        widgets: z.array(
          z
            .object({
              id: sourced(z.string(), 'svc-identity:layout widget id'),
              widgetType: sourced(z.string(), 'svc-identity:layout widget kind'),
              typeSlot: absent('not-offered', 'int'),
              position: z
                .object({
                  x: sourced(z.number().int(), 'svc-identity:layout grid'),
                  y: sourced(z.number().int(), 'svc-identity:layout grid'),
                })
                .strict(),
              size: z
                .object({
                  height: sourced(z.number().int(), 'svc-identity:layout grid'),
                  width: sourced(z.number().int(), 'svc-identity:layout grid'),
                })
                .strict(),
            })
            .strict(),
        ),
        activeHotkeysWidgetId: absent('not-offered', 'string'),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/desk/settings */
export const deskSettingsResponse = z
  .object({
    appSettings: z
      .object({
        lastEquityOrderFormFields: z
          .object({
            equityLastSelectedSession: absent('equities-only', 'string'),
            equityQuantityType: absent('equities-only', 'string'),
            equityTrailTypeUnit: absent('equities-only', 'string'),
          })
          .strict(),
        lastOptionOrderFormFields: z
          .object({
            optionRatioQuantityType: absent('equities-only', 'string'),
            optionLastSelectedSession: absent('equities-only', 'string'),
          })
          .strict(),
        backgroundAura: z
          .object({
            variant: absent('equities-only', 'string'),
          })
          .strict(),
        releaseSettings: z
          .object({
            releaseGroup: absent('equities-only', 'string'),
          })
          .strict(),
        lastCryptoOrderFormFields: z
          .object({
            cryptoAmountType: absent('equities-only', 'string'),
          })
          .strict(),
        isAutoSendDisclosureSigned: absent('equities-only', 'bool'),
        lastAccessedAt: absent('equities-only', 'datetime'),
        orderFormSettings: z
          .object({
            equityTimeInForceLongOrder: absent('equities-only', 'string'),
            equityTradingSessionLongOrder: absent('equities-only', 'string'),
            equityTimeInForceShortOrder: absent('equities-only', 'string'),
            equityTradingSessionShortOrder: absent('equities-only', 'string'),
            futuresTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
            cryptoTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
            cryptoAmountType: absent('equities-only', 'string'),
            optionsTimeInForce: absent('equities-only', 'string'),
            optionsTradingSession: absent('equities-only', 'string'),
          })
          .strict(),
        generalSettings: z
          .object({
            loadingSoundEnabled: absent('equities-only', 'bool'),
            tradingSoundEnabled: absent('equities-only', 'bool'),
            sessionChangeSoundEnabled: absent('equities-only', 'bool'),
            appColorTheme: absent('equities-only', 'string'),
            privacyModeEnabled: sourced(z.boolean(), 'svc-identity:trade.desk.settings privacy'),
            appThemeMode: sourced(z.string(), 'svc-identity:preferences theme (dark only in the beta)'),
          })
          .strict(),
        lastSelectedAccount: absent('equities-only', 'string'),
        lastOptionChainMode: absent('equities-only', 'string'),
        isAutoSendDisclosureExpired: absent('equities-only', 'bool'),
        isAutoSendNewVersionSigned: absent('equities-only', 'bool'),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/desk/widget-settings */
export const deskWidgetSettingsResponse = z
  .object({
    widgetSettings: z.array(
      z
        .object({
          widgetId: sourced(z.string(), 'svc-identity:trade.desk.settings table sort key'),
          widgetType: sourced(z.string(), 'svc-identity:trade.desk.settings table sort key'),
          tableWidgetSettings: z
            .object({
              sortColumns: z
                .object({
                  values: z.array(
                    z
                      .object({
                        recentOrdersColumn: absent('not-offered', 'string'),
                        sortDirection: absent('not-offered', 'string'),
                      })
                      .strict(),
                  ),
                })
                .strict(),
              columns: z
                .object({
                  values: z.array(
                    z
                      .object({
                        recentOrdersColumn: absent('not-offered', 'string'),
                        width: absent('not-offered', 'int'),
                        visible: absent('not-offered', 'bool'),
                      })
                      .strict(),
                  ),
                })
                .strict(),
              groupColumns: z.object({}).strict(),
              columnFilters: z
                .object({
                  values: absent('not-offered', 'list'),
                })
                .strict(),
            })
            .strict()
            .optional(),
          socialWidgetSettings: z
            .object({
              pnlDisplayType: absent('not-offered', 'string'),
            })
            .strict()
            .optional(),
          accountInfoWidgetSettings: z
            .object({
              sections: z
                .object({
                  values: z.array(
                    z
                      .object({
                        key: absent('not-offered', 'string'),
                        visible: absent('not-offered', 'bool'),
                      })
                      .strict(),
                  ),
                })
                .strict(),
              blurEnabled: absent('not-offered', 'bool'),
            })
            .strict()
            .optional(),
          optionChainWidgetSettings: z
            .object({
              expandedExpirationDates: z
                .object({
                  values: absent('not-offered', 'list'),
                })
                .strict(),
              tableSettings: z
                .object({
                  sortColumns: z
                    .object({
                      values: z.array(
                        z
                          .object({
                            sortDirection: absent('not-offered', 'string'),
                            optionChainColumn: absent('not-offered', 'string'),
                          })
                          .strict(),
                      ),
                    })
                    .strict(),
                  columns: z
                    .object({
                      values: z.array(
                        z
                          .object({
                            width: absent('not-offered', 'int'),
                            visible: absent('not-offered', 'bool'),
                            optionChainColumn: absent('not-offered', 'string'),
                          })
                          .strict(),
                      ),
                    })
                    .strict(),
                  groupColumns: z.object({}).strict(),
                  columnFilters: z
                    .object({
                      values: z.array(
                        z
                          .object({
                            values: z.array(absent('not-offered', 'string')),
                            optionChainColumn: absent('not-offered', 'string'),
                          })
                          .strict(),
                      ),
                    })
                    .strict(),
                })
                .strict(),
              showSeriesVolatility: absent('not-offered', 'bool'),
              chainMode: absent('not-offered', 'string'),
              focusedChainTableSettings: z
                .object({
                  sortColumns: z
                    .object({
                      values: z.array(
                        z
                          .object({
                            sortDirection: absent('not-offered', 'string'),
                            optionChainColumn: absent('not-offered', 'string'),
                          })
                          .strict(),
                      ),
                    })
                    .strict(),
                  columns: z
                    .object({
                      values: z.array(
                        z
                          .object({
                            width: absent('not-offered', 'int'),
                            visible: absent('not-offered', 'bool'),
                            optionChainColumn: absent('not-offered', 'string'),
                          })
                          .strict(),
                      ),
                    })
                    .strict(),
                  groupColumns: z.object({}).strict(),
                  columnFilters: z
                    .object({
                      values: absent('not-offered', 'list'),
                    })
                    .strict(),
                })
                .strict(),
              showCorporateEvents: absent('not-offered', 'bool'),
            })
            .strict()
            .optional(),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/desk/widget-types/chart/settings */
export const deskChartSettingsResponse = z
  .object({
    id: sourced(z.string(), 'svc-identity:trade.desk.settings (one document per account)'),
    widgetType: absent('not-offered', 'string'),
    chartWidgetTypeSettings: z
      .object({
        favoriteIntervals: z
          .object({
            values: sourced(z.array(z.unknown()), 'svc-identity:trade.desk.settings chart intervals'),
          })
          .strict(),
        customIntervals: z
          .object({
            values: absent('not-offered', 'list'),
          })
          .strict(),
        streamIndicatorTemplate: z
          .object({
            values: absent('not-offered', 'list'),
          })
          .strict(),
        streamFavDrawingTools: z
          .object({
            values: absent('not-offered', 'list'),
          })
          .strict(),
        snapToDataEnabled: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.snap'),
        drawingModeEnabled: absent('not-offered', 'bool'),
        drawingConfig: absent('not-offered', 'string'),
        showIndicatorMarkers: absent('not-offered', 'bool'),
        showIndicatorLineMarkers: absent('not-offered', 'bool'),
        showIndicatorRibbonMarkers: absent('not-offered', 'bool'),
        showSymbolMarkers: absent('not-offered', 'bool'),
        showSymbolLineMarkers: absent('not-offered', 'bool'),
        showSymbolRibbonMarkers: absent('not-offered', 'bool'),
        showSymbolBarClosedMarkers: absent('not-offered', 'bool'),
        showGrid: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart switches.gridLines'),
        showGridHorizontalLines: absent('not-offered', 'bool'),
        showGridVerticalLines: absent('not-offered', 'bool'),
        snapCrosshairToPriceEnabled: absent('not-offered', 'bool'),
        zoom: sourced(z.string(), 'svc-identity:trade.desk.settings chart look.zoom'),
        snapCrosshairToPrice: absent('not-offered', 'string'),
        showHighLowPrice: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.highLow'),
        showmarket: absent('not-offered', 'bool'),
        showmarketOhlcv: absent('not-offered', 'bool'),
        showmarketIndicators: absent('not-offered', 'bool'),
        showExtendedHours: absent('not-offered', 'bool'),
        showTradingSessionHighlights: absent('not-offered', 'bool'),
        showVolumeEnabled: absent('not-offered', 'bool'),
        showVolume: sourced(z.string(), 'svc-identity:trade.desk.settings chart look (volume study)'),
        tradeFromChart: absent('not-offered', 'bool'),
        tradeFromChartCurrentPrice: absent('not-offered', 'bool'),
        tradeFromChartTopLeft: absent('not-offered', 'bool'),
        showOpenOrders: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.openOrders'),
        showOpenMarketOrders: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.orderKinds.market'),
        showOpenLimitOrders: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.orderKinds.limit'),
        showOpenStopMarketOrders: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.orderKinds.stopMarket'),
        showOpenStopLimitOrders: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.orderKinds.stopLimit'),
        showOpenTrailingStopOrders: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.orderKinds.trailingStop'),
        showOpenPositionsEnabled: absent('not-offered', 'bool'),
        showOpenPositions: sourced(z.string(), 'svc-identity:trade.desk.settings chart look.openPositions'),
        assetComparisonSettings: z
          .object({
            showMarkers: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.compareMarkers'),
            showRibbonMarkers: absent('not-offered', 'bool'),
            showLineMarkers: absent('not-offered', 'bool'),
            showTickerMarkers: absent('not-offered', 'bool'),
          })
          .strict(),
        showIndicatorName: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.mainName'),
        showSymbolTickerMarkers: absent('not-offered', 'bool'),
        lastUsedDrawingTypes: z
          .object({
            lineType: absent('not-offered', 'string'),
            shapeType: absent('not-offered', 'string'),
            advancedType: absent('not-offered', 'string'),
            annotationType: absent('not-offered', 'string'),
          })
          .strict(),
        drawingSyncEnabled: absent('not-offered', 'bool'),
        topDisplaySettings: z
          .object({
            showOpen: absent('not-offered', 'bool'),
            showClose: absent('not-offered', 'bool'),
            showHigh: absent('not-offered', 'bool'),
            showLow: absent('not-offered', 'bool'),
            showVolume: absent('not-offered', 'bool'),
            showRange: absent('not-offered', 'bool'),
            showChange: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart switches.showChange'),
          })
          .strict(),
        showSymbolExtendedHoursLineMarkers: absent('not-offered', 'bool'),
        showSymbolExtendedHoursRibbonMarkers: absent('not-offered', 'bool'),
        autoSendTradingEnabled: absent('not-offered', 'bool'),
        equityTimeInForceLongOrder: absent('not-offered', 'string'),
        equityTradingSessionLongOrder: absent('not-offered', 'string'),
        equityTimeInForceShortOrder: absent('not-offered', 'string'),
        equityTradingSessionShortOrder: absent('not-offered', 'string'),
        futuresTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
        cryptoTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
        cryptoAmountType: absent('not-offered', 'string'),
        showAlerts: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart switches.alertLevels'),
        showOptionPositionsOnUnderlying: absent('not-offered', 'bool'),
        stackLabelsEnabled: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.stackLabels'),
        showOutOfViewLabels: absent('not-offered', 'bool'),
      })
      .strict(),
    appType: absent('not-offered', 'string'),
  })
  .strict();

/** GET /desk/v1/desk/widget-types/ladder/settings */
export const deskLadderSettingsResponse = z
  .object({
    id: absent('equities-only', 'uuid'),
    widgetType: absent('equities-only', 'string'),
    appType: absent('equities-only', 'string'),
    ladderWidgetTypeSettings: z
      .object({
        autoSendTradingEnabled: absent('equities-only', 'bool'),
        timeInForce: absent('equities-only', 'string'),
        tradingSession: absent('equities-only', 'string'),
        cryptoTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
        futuresTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
        cryptoAmountType: absent('equities-only', 'string'),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/charts/comparisons */
export const chartsComparisonsResponse = z
  .object({
    assetComparisons: sourced(z.array(z.unknown()), 'svc-identity:trade.desk.settings comparisons (market symbols)'),
  })
  .strict();

/** GET /desk/v1/charts/drawings */
export const chartsDrawingsResponse = z
  .object({
    drawings: sourced(z.array(z.unknown()), 'svc-identity:trade.desk.settings drawings document'),
  })
  .strict();

/** GET /desk/v1/markets/instruments */
export const marketsInstrumentsResponse = z
  .object({
    next: absent('equities-only', 'null'),
    previous: absent('equities-only', 'null'),
    results: z.array(
      z
        .object({
          id: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
          url: absent('equities-only', 'url'),
          quote: absent('equities-only', 'url'),
          fundamentals: absent('equities-only', 'url'),
          splits: absent('equities-only', 'url'),
          state: sourced(z.string(), 'hyperliquid:meta.universe[].isDelisted'),
          market: absent('equities-only', 'url'),
          simpleName: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
          name: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
          tradeable: sourced(z.boolean(), 'hyperliquid:meta.universe[].isDelisted (negated)'),
          tradability: absent('equities-only', 'string'),
          symbol: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
          externalInstrumentId: absent('equities-only', 'string'),
          marginInitialRatio: sourced(decimal, 'hyperliquid:meta.universe[].maxLeverage (1/maxLeverage)'),
          maintenanceRatio: absent('equities-only', 'decimal'),
          country: absent('equities-only', 'string'),
          dayTradeRatio: absent('equities-only', 'decimal'),
          listDate: absent('equities-only', 'date'),
          minTickSize: sourced(z.unknown(), 'ours: tick from szDecimals (venue-hyperliquid market-terms)'),
          type: sourced(z.string(), 'hyperliquid:market kind (perpetual|spot)'),
          tradableChainId: absent('equities-only', 'uuid'),
          clearingTradability: absent('equities-only', 'string'),
          affiliateTradability: absent('equities-only', 'string'),
          fractionalTradability: absent('equities-only', 'string'),
          shortSellingTradability: absent('equities-only', 'string'),
          defaultCollarFraction: absent('equities-only', 'decimal'),
          ipoProgramStatus: absent('equities-only', 'string'),
          ipoProgramCobDeadline: absent('equities-only', 'datetime'),
          ipoProspectusUrl: absent('equities-only', 'url'),
          ipoRoadshowUrl: absent('equities-only', 'url'),
          isHighInvestmentRisk: absent('equities-only', 'bool'),
          isHighRiskForSocial: absent('equities-only', 'bool'),
          isSpac: absent('equities-only', 'bool'),
          isTest: absent('equities-only', 'bool'),
          ipoProgramSupportsDsp: absent('equities-only', 'bool'),
          ipoaStartDate: absent('equities-only', 'date'),
          extendedHoursFractionalTradability: absent('equities-only', 'bool'),
          internalHaltReason: absent('equities-only', 'string'),
          internalHaltDetails: absent('equities-only', 'string'),
          internalHaltSessions: absent('equities-only', 'null'),
          internalHaltStartTime: absent('equities-only', 'null'),
          internalHaltEndTime: absent('equities-only', 'null'),
          internalHaltSource: absent('equities-only', 'string'),
          allDayTradability: absent('equities-only', 'string'),
          notionalEstimatedQuantityDecimals: absent('equities-only', 'int'),
          taxSecurityType: absent('equities-only', 'string'),
          reservedBuyingPowerPercentQueued: absent('equities-only', 'decimal'),
          reservedBuyingPowerPercentImmediate: absent('equities-only', 'decimal'),
          otcMarketTier: absent('equities-only', 'string'),
          carRequired: absent('equities-only', 'bool'),
          highRiskMaintenanceRatio: absent('equities-only', 'decimal'),
          lowRiskMaintenanceRatio: absent('equities-only', 'decimal'),
          defaultPresetPercentLimit: absent('equities-only', 'decimal'),
          affiliate: absent('equities-only', 'string'),
          accountTypeTradabilities: z.array(
            z
              .object({
                accountType: absent('equities-only', 'string'),
                accountTypeTradability: absent('equities-only', 'string'),
              })
              .strict(),
          ),
          issuerType: absent('equities-only', 'string'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/markets/{instrumentId}/short-availability — not served: equities-only (stock borrow fee and inventory; perps short freely) */
export const marketsShortAvailabilityResponse = z
  .object({
    instrument: absent('equities-only', 'url'),
    instrumentId: absent('equities-only', 'uuid'),
    fee: absent('equities-only', 'decimal'),
    feeTimestamp: absent('equities-only', 'datetime'),
    inventoryRange: absent('equities-only', 'string'),
    inventoryTimestamp: absent('equities-only', 'datetime'),
    dailyFee: absent('equities-only', 'decimal'),
    createdAt: absent('equities-only', 'datetime'),
    updatedAt: absent('equities-only', 'datetime'),
  })
  .strict();

/** GET /desk/v1/desk/experiments/{experimentId} — not served: vendor-internal (the recording's A/B experiments) */
export const deskExperimentResponse = z
  .object({
    experiments: z.array(
      z
        .object({
          name: absent('vendor-internal', 'string'),
          variation: absent('vendor-internal', 'string'),
          surveyVariant: absent('vendor-internal', 'bool'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/accounts/{accountId}/margin-eligibility — not served: brokerage-account (stock margin upgrade) */
export const accountsMarginEligibilityResponse = z
  .object({
    accountNumber: absent('brokerage-account', 'string'),
    items: z.array(
      z
        .object({
          passed: absent('brokerage-account', 'bool'),
          itemType: absent('brokerage-account', 'string'),
          errorMessage: absent('brokerage-account', 'null'),
          marginUpgradeBlocked: absent('brokerage-account', 'null'),
          minimumDeposit: z
            .object({
              currencyCode: absent('brokerage-account', 'string'),
              currencyId: absent('brokerage-account', 'uuid'),
              amount: absent('brokerage-account', 'string'),
            })
            .strict()
            .optional(),
          recommendedDeposit: z
            .object({
              currencyCode: absent('brokerage-account', 'string'),
              currencyId: absent('brokerage-account', 'uuid'),
              amount: absent('brokerage-account', 'string'),
            })
            .strict()
            .optional(),
          requiredDepositToEnableMargin: z
            .object({
              currencyCode: absent('brokerage-account', 'string'),
              currencyId: absent('brokerage-account', 'uuid'),
              amount: absent('brokerage-account', 'string'),
            })
            .strict()
            .optional(),
          minimumEquityToUpgrade: z
            .object({
              currencyCode: absent('brokerage-account', 'string'),
              currencyId: absent('brokerage-account', 'uuid'),
              amount: absent('brokerage-account', 'string'),
            })
            .strict()
            .optional(),
        })
        .strict(),
    ),
    marginUpgradeBlocked: absent('brokerage-account', 'null'),
    skipMin2kEquityCheck: absent('brokerage-account', 'bool'),
    failedEligibilityCheck: absent('brokerage-account', 'null'),
  })
  .strict();

/** GET /desk/v1/accounts/{accountId}/margin-upgrade-restrictions — not served: brokerage-account (stock margin upgrade; recorded only as a 400) */
export const accountsMarginUpgradeRestrictionsResponse = absent('brokerage-account', 'body');

/** GET /desk/v1/markets/earnings — not served: equities-only (company earnings) */
export const marketsEarningsResponse = z
  .object({
    results: z.array(
      z
        .object({
          symbol: absent('equities-only', 'string'),
          instrument: absent('equities-only', 'url'),
          year: absent('equities-only', 'int'),
          quarter: absent('equities-only', 'int'),
          eps: z
            .object({
              estimate: absent('equities-only', 'decimal'),
              actual: absent('equities-only', 'decimal'),
            })
            .strict(),
          report: z
            .object({
              date: absent('equities-only', 'date'),
              time: absent('equities-only', 'datetime'),
              timing: absent('equities-only', 'string'),
              verified: absent('equities-only', 'bool'),
            })
            .strict(),
          call: z
            .object({
              datetime: absent('equities-only', 'datetime'),
              broadcastUrl: absent('equities-only', 'null'),
              replayUrl: absent('equities-only', 'url'),
            })
            .strict()
            .nullable(),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/markets/short-sale-restriction — not served: equities-only (short-sale restriction rule) */
export const marketsShortSaleRestrictionResponse = z
  .object({
    status: absent('equities-only', 'string'),
    data: z.array(
      z
        .object({
          status: absent('equities-only', 'string'),
          data: z
            .object({
              symbol: absent('equities-only', 'string'),
              instrumentId: absent('equities-only', 'uuid'),
              ssrCode: absent('equities-only', 'int'),
              ssrOn: absent('equities-only', 'bool'),
              updatedAt: absent('equities-only', 'datetime'),
              codeStatusValid: absent('equities-only', 'bool'),
            })
            .strict(),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/markets/{instrumentId}/stats */
export const marketsStatsResponse = z
  .object({
    open: sourced(decimal, 'hyperliquid:metaAndAssetCtxs.prevDayPx (the price 24 hours ago: trading is continuous)'),
    high: sourced(decimal, 'hyperliquid:candleSnapshot 1d.h'),
    low: sourced(decimal, 'hyperliquid:candleSnapshot 1d.l'),
    volume: sourced(decimal, 'hyperliquid:metaAndAssetCtxs.dayBaseVlm'),
    overnightVolume: absent('equities-only', 'decimal'),
    bounds: absent('equities-only', 'string'),
    marketDate: absent('equities-only', 'date'),
    averageVolume2Weeks: absent('equities-only', 'decimal'),
    averageVolume: absent('equities-only', 'decimal'),
    averageVolume30Days: absent('equities-only', 'decimal'),
    high52Weeks: absent('equities-only', 'decimal'),
    high52WeeksDate: absent('equities-only', 'date'),
    dividendYield: absent('equities-only', 'null'),
    float: absent('equities-only', 'decimal'),
    low52Weeks: absent('equities-only', 'decimal'),
    low52WeeksDate: absent('equities-only', 'date'),
    marketCap: absent('equities-only', 'decimal'),
    pbRatio: absent('equities-only', 'decimal'),
    peRatio: absent('equities-only', 'decimal'),
    sharesOutstanding: absent('equities-only', 'decimal'),
    description: absent('equities-only', 'string'),
    instrument: sourced(z.string(), 'hyperliquid:meta.universe[].name'),
    ceo: absent('equities-only', 'string'),
    headquartersCity: absent('equities-only', 'string'),
    headquartersState: absent('equities-only', 'string'),
    sector: absent('equities-only', 'string'),
    industry: absent('equities-only', 'string'),
    numEmployees: absent('equities-only', 'int'),
    yearFounded: absent('equities-only', 'int'),
    payableDate: absent('equities-only', 'null'),
    exDividendDate: absent('equities-only', 'null'),
    financialStatusIndicator: absent('equities-only', 'string'),
    financialStatusDescription: absent('equities-only', 'string'),
  })
  .strict();

/** GET /desk/v1/options/quotes — not served: equities-only (options on listed stocks) */
export const optionsQuotesResponse = z
  .object({
    results: z.array(
      z
        .object({
          adjustedMarkPrice: absent('equities-only', 'decimal'),
          adjustedMarkPriceRoundDown: absent('equities-only', 'decimal'),
          askPrice: absent('equities-only', 'decimal'),
          askSize: absent('equities-only', 'int'),
          bidPrice: absent('equities-only', 'decimal'),
          bidSize: absent('equities-only', 'int'),
          breakEvenPrice: absent('equities-only', 'decimal'),
          highPrice: absent('equities-only', 'decimal'),
          instrument: absent('equities-only', 'url'),
          instrumentId: absent('equities-only', 'uuid'),
          lastTradePrice: absent('equities-only', 'decimal'),
          lastTradeSize: absent('equities-only', 'int'),
          lowPrice: absent('equities-only', 'decimal'),
          markPrice: absent('equities-only', 'decimal'),
          openInterest: absent('equities-only', 'int'),
          previousCloseDate: absent('equities-only', 'date'),
          previousClosePrice: absent('equities-only', 'decimal'),
          updatedAt: absent('equities-only', 'datetime'),
          volume: absent('equities-only', 'int'),
          symbol: absent('equities-only', 'string'),
          occSymbol: absent('equities-only', 'string'),
          state: absent('equities-only', 'string'),
          chanceOfProfitLong: absent('equities-only', 'decimal'),
          chanceOfProfitShort: absent('equities-only', 'decimal'),
          delta: absent('equities-only', 'decimal'),
          gamma: absent('equities-only', 'decimal'),
          impliedVolatility: absent('equities-only', 'decimal'),
          rho: absent('equities-only', 'decimal'),
          theta: absent('equities-only', 'decimal'),
          vega: absent('equities-only', 'decimal'),
          pricingModel: absent('equities-only', 'string'),
          highFillRateBuyPrice: absent('equities-only', 'decimal'),
          highFillRateSellPrice: absent('equities-only', 'decimal'),
          lowFillRateBuyPrice: absent('equities-only', 'decimal'),
          lowFillRateSellPrice: absent('equities-only', 'decimal'),
          latestQuoteSession: absent('equities-only', 'string'),
          regSession: z
            .object({
              adjustedMarkPrice: absent('equities-only', 'decimal'),
              adjustedMarkPriceRoundDown: absent('equities-only', 'decimal'),
              markPrice: absent('equities-only', 'decimal'),
              markPriceTimestamp: absent('equities-only', 'datetime'),
            })
            .strict(),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/options/chains/{chainId}/stats — not served: equities-only (options on listed stocks) */
export const optionsChainStatsResponse = z
  .object({
    status: absent('equities-only', 'string'),
    data: z
      .object({
        status: absent('equities-only', 'string'),
        data: z
          .object({
            chainId: absent('equities-only', 'uuid'),
            chainSymbol: absent('equities-only', 'string'),
            underlyingType: absent('equities-only', 'string'),
            underlyingPrice: absent('equities-only', 'decimal'),
            underlyingExpectedMoveByDate: z.record(z.string(), absent('equities-only', 'decimal')),
            atmIvByDate: z.record(z.string(), absent('equities-only', 'decimal')),
            daysToExpirationByDate: z.record(z.string(), absent('equities-only', 'decimal')),
            updatedAt: absent('equities-only', 'datetime'),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/markets/quotes */
export const marketsQuotesResponse = z
  .object({
    results: z.array(
      z
        .object({
          askPrice: sourced(decimal.nullable(), 'svc-trade:venue tickers.ask (best ask)'),
          askSize: absent('not-offered', 'int'),
          venueAskTime: absent('not-offered', 'datetime'),
          bidPrice: sourced(decimal.nullable(), 'svc-trade:venue tickers.bid (best bid)'),
          bidSize: absent('not-offered', 'int'),
          venueBidTime: absent('not-offered', 'datetime'),
          lastTradePrice: sourced(decimal.nullable(), 'svc-trade:venue tickers.last, else .mark for a perpetual'),
          venueLastTradeTime: absent('not-offered', 'datetime'),
          lastExtendedHoursTradePrice: absent('equities-only', 'decimal'),
          lastNonRegTradePrice: absent('equities-only', 'decimal'),
          venueLastNonRegTradeTime: absent('equities-only', 'datetime'),
          previousClose: sourced(decimal.nullable(), 'svc-trade:venue tickers.open (the price 24 hours ago: trading is continuous)'),
          adjustedPreviousClose: absent('equities-only', 'decimal'),
          previousCloseDate: absent('equities-only', 'date'),
          symbol: sourced(z.string(), 'svc-trade:venue tickers.symbol'),
          tradingHalted: sourced(z.boolean().nullable(), "ours: svc-trade venue market-states.status is 'halted'"),
          hasTraded: sourced(z.boolean(), 'ours: a last price exists'),
          lastTradePriceSource: absent('equities-only', 'string'),
          lastNonRegTradePriceSource: absent('equities-only', 'string'),
          updatedAt: sourced(isoDateTime, 'svc-trade:venue tickers.asOf'),
          instrument: absent('equities-only', 'url'),
          instrumentId: sourced(z.string(), 'svc-trade:venue tickers.symbol'),
          state: sourced(z.string().nullable(), 'svc-trade:venue market-states.status'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/markets/stream-ticket — not served: auth (our market stream is public and needs no per-session token) */
export const marketsStreamTicketResponse = z
  .object({
    status: absent('auth', 'string'),
    data: z
      .object({
        status: absent('auth', 'string'),
        data: z
          .object({
            token: absent('auth', 'string'),
            wssUrl: absent('auth', 'string'),
            expiration: absent('auth', 'datetime'),
            ttlMs: absent('auth', 'string'),
            streamId: absent('auth', 'string'),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/markets/{marketId}/hours/{date} */
export const marketsHoursResponse = z
  .object({
    date: sourced(isoDate, 'ours: the asked date'),
    isOpen: sourced(z.boolean(), 'ours: always true (continuous trading)'),
    opensAt: absent('equities-only', 'datetime'),
    closesAt: absent('equities-only', 'datetime'),
    lateOptionClosesAt: absent('equities-only', 'datetime'),
    extendedOpensAt: absent('equities-only', 'datetime'),
    extendedClosesAt: absent('equities-only', 'datetime'),
    allDayOpensAt: absent('equities-only', 'datetime'),
    allDayClosesAt: absent('equities-only', 'datetime'),
    previousOpenHours: absent('equities-only', 'url'),
    nextOpenHours: absent('equities-only', 'url'),
    indexOption0dteClosesAt: absent('equities-only', 'datetime'),
    indexOptionNon0dteClosesAt: absent('equities-only', 'datetime'),
    indexOptionsExtendedHours: z
      .object({
        overnightOpensAt: absent('equities-only', 'datetime'),
        overnightClosesAt: absent('equities-only', 'datetime'),
      })
      .strict(),
    equityOptionsExtendedHours: z
      .object({
        preMarketOpensAt: absent('equities-only', 'datetime'),
        preMarketClosesAt: absent('equities-only', 'datetime'),
      })
      .strict(),
    fxOpensAt: absent('equities-only', 'datetime'),
    fxClosesAt: absent('equities-only', 'datetime'),
    fxIsOpen: absent('equities-only', 'bool'),
    fxIsOpenHolidayInclusive: absent('equities-only', 'bool'),
    fxIsOpenWeekendInclusive: absent('equities-only', 'bool'),
    fxNextOpenHours: absent('equities-only', 'datetime'),
    isTwentyFourSevenOpen: sourced(z.boolean(), 'ours: always true (continuous trading)'),
    twentyFourSevenOpensAt: absent('equities-only', 'datetime'),
    twentyFourSevenClosesAt: absent('equities-only', 'datetime'),
    previousTwentyFourSevenMarketHours: absent('equities-only', 'url'),
    nextTwentyFourSevenMarketHours: absent('equities-only', 'url'),
  })
  .strict();

/** GET /desk/v1/alerts/history */
export const alertsHistoryResponse = z
  .object({
    alerts: sourced(z.array(z.unknown()), 'svc-notify:alert triggers'),
    nextPageToken: sourced(z.string(), 'svc-notify:alerts cursor'),
    totalUnreadCount: absent('not-offered', 'int'),
  })
  .strict();

/** GET /desk/v1/alerts */
export const alertsListResponse = z
  .object({
    nextPageToken: sourced(z.string(), 'svc-notify:alerts cursor'),
    assetClass: absent('listed-futures', 'string'),
    assetId: absent('listed-futures', 'uuid'),
    alertSettings: z.array(
      z
        .object({
          settingId: sourced(z.string(), 'svc-notify:alert.id'),
          assetClass: absent('listed-futures', 'string'),
          assetId: sourced(z.string(), 'svc-notify:alert.symbol'),
          assetSymbol: sourced(z.string(), 'svc-notify:alert.symbol'),
          enabled: sourced(z.boolean(), 'svc-notify:alert.active'),
          createdAt: sourced(isoDateTime, 'svc-notify:alert.createdAt'),
          updatedAt: sourced(isoDateTime, 'svc-notify:alert.updatedAt'),
          settingType: absent('listed-futures', 'string'),
          settingDetails: z
            .object({
              priceThreshold: z
                .object({
                  targetPrice: z
                    .object({
                      amount: sourced(decimal, 'svc-notify:alert.price'),
                      currency: absent('listed-futures', 'string'),
                    })
                    .strict(),
                })
                .strict(),
            })
            .strict(),
          assetDisplayName: absent('listed-futures', 'string'),
          contractStatus: absent('listed-futures', 'string'),
          futuresAlertLevel: absent('listed-futures', 'string'),
        })
        .strict(),
    ),
    alertLimitReached: sourced(z.boolean(), 'svc-notify:alert quota'),
  })
  .strict();

/** GET /desk/v1/notices */
export const noticesStackResponse = z
  .object({
    next: absent('not-offered', 'null'),
    previous: absent('not-offered', 'null'),
    results: z.array(
      z
        .object({
          cardId: sourced(z.string(), 'svc-notify:notice.id'),
          loadId: absent('not-offered', 'uuid'),
          category: sourced(z.number().int(), 'svc-notify:notice.category'),
          type: absent('not-offered', 'string'),
          title: sourced(z.string(), 'svc-notify:notice.title'),
          message: sourced(z.string(), 'svc-notify:notice.body'),
          callToAction: absent('not-offered', 'string'),
          action: absent('not-offered', 'string'),
          icon: absent('not-offered', 'string'),
          fixed: absent('not-offered', 'bool'),
          time: absent('not-offered', 'null'),
          showIfUnsupported: absent('not-offered', 'bool'),
          url: sourced(z.string(), 'svc-notify:notice.link'),
          sideImage: z
            .object({
              asset: absent('not-offered', 'string'),
              android: z
                .object({
                  assetPath: absent('not-offered', 'string'),
                  width: absent('not-offered', 'int'),
                })
                .strict(),
              ios: z
                .object({
                  assetPath: absent('not-offered', 'string'),
                  width: absent('not-offered', 'int'),
                })
                .strict(),
            })
            .strict(),
          fontSize: absent('not-offered', 'string'),
          createdAt: sourced(isoDateTime, 'svc-notify:notice.createdAt'),
          seen: sourced(z.boolean(), 'svc-notify:notice.read'),
          sideLottie: absent('not-offered', 'null'),
          segments: absent('not-offered', 'null'),
          template: absent('not-offered', 'null'),
          eventOneOnOne: absent('not-offered', 'null'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/options/rate-intervals — not served: equities-only (options pricing inputs for listed stocks) */
export const optionsRateIntervalsResponse = z
  .object({
    interestRateIntervals: z.array(
      z
        .object({
          months: absent('equities-only', 'int'),
          rate: absent('equities-only', 'num'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/options/chains — not served: equities-only (options on listed stocks) */
export const optionsChainsResponse = z
  .object({
    next: absent('equities-only', 'null'),
    previous: absent('equities-only', 'null'),
    results: z.array(
      z
        .object({
          id: absent('equities-only', 'uuid'),
          symbol: absent('equities-only', 'string'),
          canOpenPosition: absent('equities-only', 'bool'),
          cashComponent: absent('equities-only', 'null'),
          expirationDates: z.array(absent('equities-only', 'date')),
          tradeValueMultiplier: absent('equities-only', 'decimal'),
          underlyingInstruments: z.array(
            z
              .object({
                id: absent('equities-only', 'uuid'),
                instrument: absent('equities-only', 'url'),
                quantity: absent('equities-only', 'int'),
              })
              .strict(),
          ),
          minTicks: z
            .object({
              aboveTick: absent('equities-only', 'decimal'),
              belowTick: absent('equities-only', 'decimal'),
              cutoffPrice: absent('equities-only', 'decimal'),
            })
            .strict(),
          minTicksMultileg: z
            .object({
              aboveTick: absent('equities-only', 'decimal'),
              belowTick: absent('equities-only', 'decimal'),
              cutoffPrice: absent('equities-only', 'decimal'),
            })
            .strict(),
          lateCloseState: absent('equities-only', 'string'),
          extendedHoursState: absent('equities-only', 'string'),
          underlyings: z.array(
            z
              .object({
                type: absent('equities-only', 'string'),
                id: absent('equities-only', 'uuid'),
                symbol: absent('equities-only', 'string'),
                quantity: absent('equities-only', 'int'),
              })
              .strict(),
          ),
          settleOnOpen: absent('equities-only', 'bool'),
          selloutTimeToExpiration: absent('equities-only', 'int'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/options/instruments — not served: equities-only (options on listed stocks) */
export const optionsInstrumentsResponse = z
  .object({
    next: absent('equities-only', 'null'),
    previous: absent('equities-only', 'null'),
    results: z.array(
      z
        .object({
          id: absent('equities-only', 'uuid'),
          chainId: absent('equities-only', 'uuid'),
          chainSymbol: absent('equities-only', 'string'),
          createdAt: absent('equities-only', 'datetime'),
          expirationDate: absent('equities-only', 'date'),
          originalExpirationDate: absent('equities-only', 'date'),
          issueDate: absent('equities-only', 'date'),
          minTicks: z
            .object({
              aboveTick: absent('equities-only', 'decimal'),
              belowTick: absent('equities-only', 'decimal'),
              cutoffPrice: absent('equities-only', 'decimal'),
            })
            .strict(),
          clearingTradability: absent('equities-only', 'string'),
          state: absent('equities-only', 'string'),
          strikePrice: absent('equities-only', 'decimal'),
          tradability: absent('equities-only', 'string'),
          tradeValueMultiplier: absent('equities-only', 'decimal'),
          type: absent('equities-only', 'string'),
          updatedAt: absent('equities-only', 'datetime'),
          url: absent('equities-only', 'url'),
          selloutDatetime: absent('equities-only', 'datetime'),
          longStrategyCode: absent('equities-only', 'string'),
          shortStrategyCode: absent('equities-only', 'string'),
          underlyingType: absent('equities-only', 'string'),
          expirationDatetime: absent('equities-only', 'datetime'),
          formattedStrikePrice: absent('equities-only', 'string'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/options/settings/{accountId} — not served: equities-only (options on listed stocks) */
export const optionsSettingsResponse = z
  .object({
    accountNumber: absent('equities-only', 'string'),
    tradingOnExpirationEnabled: absent('equities-only', 'bool'),
    tradingOnExpirationState: absent('equities-only', 'string'),
    defaultPrice: absent('equities-only', 'string'),
    shortSharesOnOptionEventsEnabled: absent('equities-only', 'bool'),
    shortSharesSettingsEffectiveSince: absent('equities-only', 'null'),
  })
  .strict();

/** GET /desk/v1/options/orders — not served: equities-only (options on listed stocks; recorded empty) */
export const optionsOrdersResponse = z
  .object({
    next: absent('equities-only', 'null'),
    previous: absent('equities-only', 'null'),
    results: absent('equities-only', 'list'),
  })
  .strict();

/** GET /desk/v1/options/positions — not served: equities-only (options on listed stocks; recorded empty) */
export const optionsPositionsResponse = z
  .object({
    next: absent('equities-only', 'null'),
    previous: absent('equities-only', 'null'),
    results: absent('equities-only', 'list'),
  })
  .strict();

/** GET /desk/v1/options/upgrade-prompt — not served: brokerage-account (options-level upgrade prompt) */
export const optionsUpgradePromptResponse = z
  .object({
    shouldShow: absent('brokerage-account', 'bool'),
    shouldIncludeNullRiskTolerance: absent('brokerage-account', 'bool'),
  })
  .strict();

/** GET /desk/v1/orders/preflight — not served: equities-only (stock order checks; our check before an order is sent is svc-trade's own) */
export const ordersPreflightResponse = z
  .object({
    dayTrade: z
      .object({
        buy: z
          .object({
            extended: absent('equities-only', 'null'),
            regular: absent('equities-only', 'null'),
          })
          .strict(),
        sell: z
          .object({
            extended: absent('equities-only', 'null'),
            regular: absent('equities-only', 'null'),
          })
          .strict(),
        buyClose: z
          .object({
            extended: absent('equities-only', 'null'),
            regular: absent('equities-only', 'null'),
          })
          .strict(),
        sellOpen: z
          .object({
            extended: absent('equities-only', 'null'),
            regular: absent('equities-only', 'null'),
          })
          .strict(),
      })
      .strict(),
    slippageRisk: z
      .object({
        optionAssignments: absent('equities-only', 'list'),
        longPositions: absent('equities-only', 'list'),
        positionLegs: absent('equities-only', 'list'),
      })
      .strict(),
    shouldTriggerSuitabilityCheck: absent('equities-only', 'bool'),
    thresholdValues: z
      .object({
        extremelyMarketableLimitOrderAskBidPercent: absent('equities-only', 'decimal'),
        extremelyMarketableLimitOrderLastTradePercent: absent('equities-only', 'decimal'),
        extremelyUnmarketableLimitOrderAskBidMultiplier: absent('equities-only', 'string'),
        extremelyUnmarketableLimitOrderLastTradeMultiplier: absent('equities-only', 'string'),
        extremelyMarketableStopOrderAskBidPercent: absent('equities-only', 'decimal'),
        extremelyMarketableStopOrderLastTradePercent: absent('equities-only', 'decimal'),
        extremelyUnmarketableStopOrderAskBidMultiplier: absent('equities-only', 'string'),
        extremelyUnmarketableStopOrderLastTradeMultiplier: absent('equities-only', 'string'),
        minLargeQuantity: absent('equities-only', 'string'),
        marketCapToAdvRatio: z.record(z.string(), absent('equities-only', 'decimal')),
        maxNotional: absent('equities-only', 'decimal'),
        maxQuantity: absent('equities-only', 'string'),
      })
      .strict(),
    withholdPercentageForImmediateShareBasedMarketBuy: absent('equities-only', 'decimal'),
    sessionsKillSwitchValues: z
      .object({
        allDayTradingSessionKillSwitch: absent('equities-only', 'bool'),
        extendedHoursSessionKillSwitch: absent('equities-only', 'bool'),
      })
      .strict(),
    shouldCheckLimitPriceOutsidePriceband: absent('equities-only', 'bool'),
    shortSellingKillSwitchValue: absent('equities-only', 'bool'),
    equityOcoKillswitch: absent('equities-only', 'bool'),
  })
  .strict();

/** GET /desk/v1/portfolio/{accountId}/chart — not served: not-offered (a styled chart document; our portfolio history is typed in portfolio.summary) */
export const portfolioChartResponse = z
  .object({
    title: absent('not-offered', 'null'),
    weight: absent('not-offered', 'null'),
    lines: z.array(
      z
        .object({
          identifier: absent('not-offered', 'string'),
          segments: z.array(
            z
              .object({
                points: z.array(
                  z
                    .object({
                      x: absent('not-offered', 'num'),
                      y: absent('not-offered', 'num'),
                      cursorData: z
                        .object({
                          label: z
                            .object({
                              value: absent('not-offered', 'string'),
                              color: z
                                .object({
                                  light: absent('not-offered', 'string'),
                                  dark: absent('not-offered', 'string'),
                                })
                                .strict(),
                              textStyle: absent('not-offered', 'null'),
                            })
                            .strict(),
                          secondaryLabel: absent('not-offered', 'null'),
                          tertiaryLabel: absent('not-offered', 'null'),
                          quaternaryLabel: absent('not-offered', 'null'),
                          primaryValue: z
                            .object({
                              value: absent('not-offered', 'string'),
                              color: z
                                .object({
                                  light: absent('not-offered', 'string'),
                                  dark: absent('not-offered', 'string'),
                                })
                                .strict(),
                              textStyle: absent('not-offered', 'null'),
                            })
                            .strict(),
                          secondaryValue: z
                            .object({
                              main: z
                                .object({
                                  value: absent('not-offered', 'string'),
                                  color: z
                                    .object({
                                      light: absent('not-offered', 'string'),
                                      dark: absent('not-offered', 'string'),
                                    })
                                    .strict(),
                                  icon: absent('not-offered', 'string'),
                                  gradientColor: absent('not-offered', 'null'),
                                })
                                .strict(),
                              stringFormat: absent('not-offered', 'string'),
                              description: z
                                .object({
                                  value: absent('not-offered', 'string'),
                                  color: z
                                    .object({
                                      light: absent('not-offered', 'string'),
                                      dark: absent('not-offered', 'string'),
                                    })
                                    .strict(),
                                  textStyle: absent('not-offered', 'null'),
                                })
                                .strict(),
                              trailingIcon: absent('not-offered', 'null'),
                            })
                            .strict(),
                          tertiaryValue: absent('not-offered', 'null'),
                          quaternaryValue: absent('not-offered', 'null'),
                          priceChartData: z
                            .object({
                              dollarValue: z
                                .object({
                                  currencyCode: absent('not-offered', 'string'),
                                  currencyId: absent('not-offered', 'uuid'),
                                  amount: absent('not-offered', 'string'),
                                })
                                .strict(),
                              dollarValueForReturn: z
                                .object({
                                  currencyCode: absent('not-offered', 'string'),
                                  currencyId: absent('not-offered', 'uuid'),
                                  amount: absent('not-offered', 'string'),
                                })
                                .strict(),
                              dollarValueForRateOfReturn: z
                                .object({
                                  currencyCode: absent('not-offered', 'string'),
                                  currencyId: absent('not-offered', 'uuid'),
                                  amount: absent('not-offered', 'string'),
                                })
                                .strict(),
                            })
                            .strict(),
                          action: absent('not-offered', 'null'),
                        })
                        .strict()
                        .nullable(),
                      timestamp: absent('not-offered', 'int').optional(),
                    })
                    .strict(),
                ),
                styles: z
                  .object({
                    default: z
                      .object({
                        color: z
                          .object({
                            light: absent('not-offered', 'string'),
                            dark: absent('not-offered', 'string'),
                          })
                          .strict(),
                        opacity: absent('not-offered', 'int'),
                        lineType: z
                          .object({
                            type: absent('not-offered', 'string'),
                            strokeWidth: absent('not-offered', 'int').optional(),
                            capStyle: absent('not-offered', 'string').optional(),
                            dashGap: absent('not-offered', 'num').optional(),
                          })
                          .strict(),
                        gradientColor: absent('not-offered', 'null'),
                      })
                      .strict(),
                    active: z
                      .object({
                        color: z
                          .object({
                            light: absent('not-offered', 'string'),
                            dark: absent('not-offered', 'string'),
                          })
                          .strict(),
                        opacity: absent('not-offered', 'int'),
                        lineType: z
                          .object({
                            type: absent('not-offered', 'string'),
                            strokeWidth: absent('not-offered', 'int').optional(),
                            capStyle: absent('not-offered', 'string').optional(),
                            dashGap: absent('not-offered', 'num').optional(),
                          })
                          .strict(),
                        gradientColor: absent('not-offered', 'null'),
                      })
                      .strict(),
                    inactive: z
                      .object({
                        color: z
                          .object({
                            light: absent('not-offered', 'string'),
                            dark: absent('not-offered', 'string'),
                          })
                          .strict(),
                        opacity: absent('not-offered', 'num'),
                        lineType: z
                          .object({
                            type: absent('not-offered', 'string'),
                            strokeWidth: absent('not-offered', 'int').optional(),
                            capStyle: absent('not-offered', 'string').optional(),
                            dashGap: absent('not-offered', 'num').optional(),
                          })
                          .strict(),
                        gradientColor: absent('not-offered', 'null'),
                      })
                      .strict(),
                  })
                  .strict(),
              })
              .strict(),
          ),
          direction: absent('not-offered', 'string'),
          isPrimary: absent('not-offered', 'bool'),
          drawAnimation: absent('not-offered', 'null'),
        })
        .strict(),
    ),
    xAxis: absent('not-offered', 'null'),
    yAxis: absent('not-offered', 'null'),
    marketData: z.object({}).strict(),
    fills: absent('not-offered', 'list'),
    overlays: absent('not-offered', 'list'),
    isSmoothingEnabled: absent('not-offered', 'null'),
    id: absent('not-offered', 'uuid'),
    defaultDisplay: z
      .object({
        label: z
          .object({
            value: absent('not-offered', 'string'),
            color: z
              .object({
                light: absent('not-offered', 'string'),
                dark: absent('not-offered', 'string'),
              })
              .strict(),
            textStyle: absent('not-offered', 'null'),
          })
          .strict(),
        secondaryLabel: absent('not-offered', 'null'),
        tertiaryLabel: absent('not-offered', 'null'),
        quaternaryLabel: absent('not-offered', 'null'),
        primaryValue: z
          .object({
            value: absent('not-offered', 'string'),
            color: z
              .object({
                light: absent('not-offered', 'string'),
                dark: absent('not-offered', 'string'),
              })
              .strict(),
            textStyle: absent('not-offered', 'null'),
          })
          .strict(),
        secondaryValue: z
          .object({
            main: z
              .object({
                value: absent('not-offered', 'string'),
                color: z
                  .object({
                    light: absent('not-offered', 'string'),
                    dark: absent('not-offered', 'string'),
                  })
                  .strict(),
                icon: absent('not-offered', 'string'),
                gradientColor: absent('not-offered', 'null'),
              })
              .strict(),
            stringFormat: absent('not-offered', 'string'),
            description: z
              .object({
                value: absent('not-offered', 'string'),
                color: z
                  .object({
                    light: absent('not-offered', 'string'),
                    dark: absent('not-offered', 'string'),
                  })
                  .strict(),
                textStyle: absent('not-offered', 'null'),
              })
              .strict(),
            trailingIcon: absent('not-offered', 'null'),
          })
          .strict(),
        tertiaryValue: z
          .object({
            main: z
              .object({
                value: absent('not-offered', 'string'),
                color: z
                  .object({
                    light: absent('not-offered', 'string'),
                    dark: absent('not-offered', 'string'),
                  })
                  .strict(),
                icon: absent('not-offered', 'string'),
                gradientColor: absent('not-offered', 'null'),
              })
              .strict(),
            stringFormat: absent('not-offered', 'string'),
            description: z
              .object({
                value: absent('not-offered', 'string'),
                color: z
                  .object({
                    light: absent('not-offered', 'string'),
                    dark: absent('not-offered', 'string'),
                  })
                  .strict(),
                textStyle: absent('not-offered', 'null'),
              })
              .strict(),
            trailingIcon: absent('not-offered', 'null'),
          })
          .strict(),
        quaternaryValue: absent('not-offered', 'null'),
        priceChartData: z
          .object({
            dollarValue: z
              .object({
                currencyCode: absent('not-offered', 'string'),
                currencyId: absent('not-offered', 'uuid'),
                amount: absent('not-offered', 'string'),
              })
              .strict(),
            dollarValueForReturn: z
              .object({
                currencyCode: absent('not-offered', 'string'),
                currencyId: absent('not-offered', 'uuid'),
                amount: absent('not-offered', 'string'),
              })
              .strict(),
            dollarValueForRateOfReturn: z
              .object({
                currencyCode: absent('not-offered', 'string'),
                currencyId: absent('not-offered', 'uuid'),
                amount: absent('not-offered', 'string'),
              })
              .strict(),
          })
          .strict(),
        action: absent('not-offered', 'null'),
      })
      .strict(),
    displaySpan: absent('not-offered', 'string'),
    pageDirection: absent('not-offered', 'string'),
    chartType: absent('not-offered', 'string'),
    chartStyle: absent('not-offered', 'string'),
    accountNumber: absent('not-offered', 'string'),
    benchmarkIds: absent('not-offered', 'string'),
    spans: z
      .object({
        availableSpans: z.array(
          z
            .object({
              displayValue: absent('not-offered', 'string'),
              queryValue: absent('not-offered', 'string'),
              hasBlinkingDot: absent('not-offered', 'bool'),
            })
            .strict(),
        ),
        defaultSelectedIndex: absent('not-offered', 'int'),
      })
      .strict(),
    includeAllHours: absent('not-offered', 'bool'),
    lineOrdering: absent('not-offered', 'list'),
    performanceBaseline: z
      .object({
        currencyCode: absent('not-offered', 'string'),
        currencyId: absent('not-offered', 'uuid'),
        amount: absent('not-offered', 'string'),
      })
      .strict(),
    isForWidget: absent('not-offered', 'bool'),
    isPrivacyEnabled: absent('not-offered', 'bool'),
    displayCurrency: absent('not-offered', 'null'),
  })
  .strict();

/** GET /desk/v1/portfolio/summary */
export const portfolioSummaryResponse = z
  .object({
    clearingAccountNumber: absent('equities-only', 'string'),
    marketValue: z
      .object({
        depositAdjustedMarketValue: absent('equities-only', 'string'),
        equityMarketValue: absent('equities-only', 'string'),
        forexMarketValue: absent('equities-only', 'string'),
        optionMarketValue: absent('equities-only', 'string'),
        cash: sourced(z.string(), 'hyperliquid:spotClearinghouseState.balances[USDC].total'),
        pendingDeposits: absent('equities-only', 'string'),
        earlyAccessAmount: absent('equities-only', 'string'),
        lastCorePortfolioEquity: absent('equities-only', 'string'),
        excessMaintenanceWithUnclearedDeposits: absent('equities-only', 'string'),
        futuresMarketValue: absent('equities-only', 'string'),
        adjustedCostBasis: absent('equities-only', 'string'),
        futuresCash: absent('equities-only', 'string'),
        eventContractMarketValue: absent('equities-only', 'string'),
        swapsCash: absent('equities-only', 'string'),
        swapsCostBasis: absent('equities-only', 'string'),
        tokenizedStockMarketValue: absent('equities-only', 'string'),
        cryptoPerpetualsMarketValue: sourced(z.string(), 'hyperliquid:clearinghouseState.marginSummary.totalNtlPos'),
        marginUsed: sourced(z.string(), 'hyperliquid:clearinghouseState.marginSummary.totalMarginUsed'),
        equityShortMarketValue: absent('equities-only', 'string'),
        mutualFundMarketValue: absent('equities-only', 'string'),
        cryptoLendingMarketValue: absent('equities-only', 'string'),
        fixedIncomeMarketValue: absent('equities-only', 'string'),
        futurePerpetualsMarketValue: absent('equities-only', 'string'),
        regulatedSegregatedCash: absent('equities-only', 'string'),
        binaryOptionMarketValue: absent('equities-only', 'string'),
      })
      .strict(),
    totalReturns: z.array(
      z
        .object({
          span: sourced(z.string(), 'hyperliquid:portfolio[].period'),
          returns: sourced(z.string(), 'hyperliquid:portfolio[].pnlHistory (last)'),
          rateOfReturn: absent('equities-only', 'string'),
          baseline: absent('equities-only', 'string'),
          nonRegularHoursReturns: absent('equities-only', 'string'),
          nonRegularHoursRateOfReturn: absent('equities-only', 'string'),
          nonRegularHoursBaseline: absent('equities-only', 'string'),
        })
        .strict(),
    ),
    realizedReturns: absent('equities-only', 'list'),
    displayCurrency: sourced(z.string(), 'hyperliquid:collateral token (USDC)'),
  })
  .strict();

/** GET /desk/v1/positions */
export const positionsListResponse = z
  .object({
    next: absent('not-offered', 'null'),
    previous: absent('not-offered', 'null'),
    results: sourced(z.array(z.unknown()), 'hyperliquid:clearinghouseState.assetPositions'),
  })
  .strict();

/** GET /desk/v1/positions/{accountId}/{instrumentId} */
export const positionsGetResponse = z
  .object({
    url: absent('equities-only', 'url'),
    instrument: absent('equities-only', 'url'),
    instrumentId: sourced(z.string(), 'hyperliquid:clearinghouseState.assetPositions[].position.coin'),
    symbol: sourced(z.string(), 'hyperliquid:clearinghouseState.assetPositions[].position.coin'),
    account: absent('equities-only', 'url'),
    accountNumber: sourced(z.string(), 'hyperliquid:user address'),
    clearingAccountNumber: absent('equities-only', 'string'),
    brokerageAccountType: absent('equities-only', 'string'),
    averageBuyPrice: sourced(decimal, 'hyperliquid:clearinghouseState.assetPositions[].position.entryPx'),
    pendingAverageBuyPrice: absent('equities-only', 'decimal'),
    quantity: sourced(decimal, 'hyperliquid:clearinghouseState.assetPositions[].position.szi'),
    intradayAverageBuyPrice: absent('equities-only', 'decimal'),
    intradayQuantity: absent('equities-only', 'decimal'),
    sharesAvailableForExercise: absent('equities-only', 'decimal'),
    sharesAvailableForSells: absent('equities-only', 'decimal'),
    sharesHeldForBuys: absent('equities-only', 'decimal'),
    sharesHeldForSells: absent('equities-only', 'decimal'),
    sharesHeldForStockGrants: absent('equities-only', 'decimal'),
    sharesHeldForOptionsCollateral: absent('equities-only', 'decimal'),
    sharesHeldForOptionsEvents: absent('equities-only', 'decimal'),
    sharesHeldForAssetTransfer: absent('equities-only', 'decimal'),
    sharesPendingFromOptionsEvents: absent('equities-only', 'decimal'),
    sharesAvailableForClosingShortPosition: absent('equities-only', 'decimal'),
    ipoAllocatedQuantity: absent('equities-only', 'decimal'),
    ipoDspAllocatedQuantity: absent('equities-only', 'decimal'),
    avgCostAffected: absent('equities-only', 'bool'),
    avgCostAffectedReason: absent('equities-only', 'null'),
    isPrimaryAccount: absent('equities-only', 'bool'),
    updatedAt: sourced(isoDateTime, 'hyperliquid:clearinghouseState.time'),
    createdAt: absent('equities-only', 'datetime'),
    instrumentIsHalted: absent('equities-only', 'bool'),
    clearingCostBasis: absent('equities-only', 'decimal'),
    clearingAverageCost: absent('equities-only', 'null'),
    clearingRunningQuantity: absent('equities-only', 'decimal'),
    clearingIntradayCostBasis: absent('equities-only', 'null'),
    clearingIntradayRealizedGainLoss: absent('equities-only', 'null'),
    clearingInterdayNetProceeds: absent('equities-only', 'null'),
    clearingInterdayCloseQuantity: absent('equities-only', 'null'),
    clearingIntradayRunningQuantity: absent('equities-only', 'null'),
    clearingDirection: absent('equities-only', 'string'),
    customTaxLotSelectionEligible: absent('equities-only', 'bool'),
    hasSelectableLots: absent('equities-only', 'bool'),
    fetchTaxLotRelatedInfo: absent('equities-only', 'bool'),
    isPnlAccurate: absent('equities-only', 'bool'),
    validatedShortQuantity: absent('equities-only', 'decimal'),
    type: absent('equities-only', 'string'),
    fracsLiquidationPlacedAt: absent('equities-only', 'null'),
    shouldSuppressProjectionsForCa: absent('equities-only', 'bool'),
  })
  .strict();

/** GET /desk/v1/accounts/{accountId}/buying-power/impact — not served: brokerage-account (recorded empty; stock margin impact) */
export const ordersBuyingPowerImpactResponse = z.object({}).strict();

/** GET /desk/v1/accounts/{accountId}/buying-power/intraday — not served: brokerage-account (pattern-day-trader state) */
export const accountsIntradayBuyingPowerResponse = z
  .object({
    accountNumber: absent('brokerage-account', 'string'),
    intradayBuyingPowerState: z.object({}).strict(),
  })
  .strict();

/** GET /desk/v1/social/member — not served: social (social trading is not offered) */
export const socialMemberResponse = z
  .object({
    profile: z
      .object({
        id: absent('social', 'uuid'),
        publicUserId: absent('social', 'string'),
        username: absent('social', 'string'),
        agreementType: absent('social', 'string'),
        userStatus: absent('social', 'string'),
        userSegment: absent('social', 'string'),
        metadataTags: absent('social', 'list'),
        badgeType: absent('social', 'string'),
        profileThemeToken: absent('social', 'string'),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/social/profile — not served: social (social trading is not offered) */
export const socialProfileResponse = z
  .object({
    userUuid: absent('social', 'string'),
    privateProfileInfo: z
      .object({
        username: absent('social', 'string'),
        joinDate: absent('social', 'date'),
        profilePicture: absent('social', 'null'),
        profileColor: absent('social', 'string'),
      })
      .strict(),
    firstName: absent('social', 'string'),
    lastName: absent('social', 'string'),
    fullName: absent('social', 'string'),
    blockRelationshipId: absent('social', 'null'),
  })
  .strict();

/** GET /desk/v1/account/subscriptions — not served: not-offered (paid membership) */
export const accountSubscriptionsResponse = z
  .object({
    results: absent('not-offered', 'list'),
    next: absent('not-offered', 'null'),
    previous: absent('not-offered', 'null'),
    memberSince: absent('not-offered', 'null'),
  })
  .strict();

/** GET /desk/v1/account/user */
export const accountUserResponse = z
  .object({
    url: absent('auth', 'url'),
    id: sourced(z.string(), 'svc-identity:user.id'),
    idInfo: absent('auth', 'url'),
    username: absent('auth', 'string'),
    email: sourced(z.string(), 'svc-identity:user.email'),
    emailVerified: sourced(z.boolean(), 'svc-identity:user.emailVerified'),
    firstName: absent('auth', 'string'),
    lastName: absent('auth', 'string'),
    origin: z
      .object({
        locality: absent('auth', 'string'),
      })
      .strict(),
    profileName: absent('auth', 'string'),
    createdAt: sourced(isoDateTime, 'svc-identity:user.createdAt'),
    hasMononym: absent('auth', 'null'),
    moderationRemoved: absent('auth', 'null'),
  })
  .strict();

/** GET /desk/v1/account/address — not served: auth (residential address is held by identity verification, never served to the desk) */
export const accountAddressResponse = z
  .object({
    id: absent('auth', 'uuid'),
    updatedAt: absent('auth', 'datetime'),
    createdAt: absent('auth', 'datetime'),
    address: absent('auth', 'string'),
    subject: absent('auth', 'null'),
    line1: absent('auth', 'string'),
    line2: absent('auth', 'null'),
    locality: absent('auth', 'string'),
    region: absent('auth', 'string'),
    county: absent('auth', 'null'),
    postalCode: absent('auth', 'string'),
    country: absent('auth', 'string'),
    user: z
      .object({
        id: absent('auth', 'uuid'),
        updatedAt: absent('auth', 'datetime'),
        createdAt: absent('auth', 'datetime'),
        uuid: absent('auth', 'uuid'),
        origin: absent('auth', 'string'),
        userType: absent('auth', 'string'),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/orders/recent */
export const ordersRecentResponse = z
  .object({
    results: z.array(
      z
        .object({
          id: sourced(z.string(), 'hyperliquid:order.oid'),
          assetType: sourced(z.string(), 'hyperliquid:market kind (perpetual|spot)'),
          symbol: sourced(z.string(), 'hyperliquid:order.coin'),
          type: sourced(z.string(), 'hyperliquid:order.orderType'),
          submittedAt: sourced(isoDateTime, 'hyperliquid:order.timestamp'),
          quantity: sourced(z.string(), 'hyperliquid:order.origSz'),
          limitPrice: z
            .object({
              amount: sourced(z.string(), 'hyperliquid:order.limitPx'),
              currencyCode: sourced(z.string(), 'hyperliquid:collateral token (USDC)'),
            })
            .strict(),
          timeInForce: sourced(z.string(), 'hyperliquid:order.tif'),
          session: absent('equities-only', 'string'),
          updatedAt: sourced(isoDateTime, 'hyperliquid:historicalOrders.statusTimestamp'),
          filledQuantity: sourced(z.string(), 'ours: origSz - sz'),
          equityOrder: z
            .object({
              side: sourced(z.string(), 'hyperliquid:order.side'),
              instrumentId: absent('equities-only', 'uuid'),
              pegType: absent('equities-only', 'string'),
              percentagePeg: absent('equities-only', 'string'),
              positionEffect: absent('equities-only', 'string'),
              rootAdvancedOrderId: absent('equities-only', 'string'),
              rootAdvancedOrderContingencyType: absent('equities-only', 'string'),
              parentAdvancedOrderId: absent('equities-only', 'string'),
              parentAdvancedOrderContingencyType: absent('equities-only', 'string'),
            })
            .strict(),
          cancellable: sourced(z.boolean(), 'ours: status is open'),
          isEditable: absent('equities-only', 'bool'),
          derivedState: sourced(z.string(), 'hyperliquid:historicalOrders.status (mapOrderStatus)'),
          placedBy: absent('equities-only', 'string'),
          agentDisplayName: absent('equities-only', 'string'),
        })
        .strict(),
    ),
    failedAssetTypes: absent('equities-only', 'list'),
  })
  .strict();

/** PATCH /desk/v1/desk/settings */
export const deskUpdateSettingsResponse = z
  .object({
    appSettings: z
      .object({
        lastEquityOrderFormFields: z
          .object({
            equityLastSelectedSession: absent('equities-only', 'string'),
            equityQuantityType: absent('equities-only', 'string'),
            equityTrailTypeUnit: absent('equities-only', 'string'),
          })
          .strict(),
        lastOptionOrderFormFields: z
          .object({
            optionRatioQuantityType: absent('equities-only', 'string'),
            optionLastSelectedSession: absent('equities-only', 'string'),
          })
          .strict(),
        backgroundAura: z
          .object({
            variant: absent('equities-only', 'string'),
          })
          .strict(),
        releaseSettings: z
          .object({
            releaseGroup: absent('equities-only', 'string'),
          })
          .strict(),
        lastCryptoOrderFormFields: z
          .object({
            cryptoAmountType: absent('equities-only', 'string'),
          })
          .strict(),
        isAutoSendDisclosureSigned: absent('equities-only', 'bool'),
        lastAccessedAt: absent('equities-only', 'datetime'),
        orderFormSettings: z
          .object({
            equityTimeInForceLongOrder: absent('equities-only', 'string'),
            equityTradingSessionLongOrder: absent('equities-only', 'string'),
            equityTimeInForceShortOrder: absent('equities-only', 'string'),
            equityTradingSessionShortOrder: absent('equities-only', 'string'),
            futuresTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
            cryptoTimeInForce: sourced(z.string(), 'svc-identity:trade.desk.settings order defaults.timeInForce'),
            cryptoAmountType: absent('equities-only', 'string'),
            optionsTimeInForce: absent('equities-only', 'string'),
            optionsTradingSession: absent('equities-only', 'string'),
          })
          .strict(),
        generalSettings: z
          .object({
            loadingSoundEnabled: absent('equities-only', 'bool'),
            tradingSoundEnabled: absent('equities-only', 'bool'),
            sessionChangeSoundEnabled: absent('equities-only', 'bool'),
            appColorTheme: absent('equities-only', 'string'),
            privacyModeEnabled: sourced(z.boolean(), 'svc-identity:trade.desk.settings privacy'),
            appThemeMode: sourced(z.string(), 'svc-identity:preferences theme (dark only in the beta)'),
          })
          .strict(),
        lastSelectedAccount: absent('equities-only', 'string'),
        lastOptionChainMode: absent('equities-only', 'string'),
        isAutoSendDisclosureExpired: absent('equities-only', 'bool'),
        isAutoSendNewVersionSigned: absent('equities-only', 'bool'),
      })
      .strict(),
  })
  .strict();

/** PATCH /desk/v1/desk/widget-settings */
export const deskUpdateWidgetSettingsResponse = z
  .object({
    widgetSettings: z
      .object({
        widgetId: sourced(z.string(), 'svc-identity:trade.desk.settings (key)'),
        widgetType: sourced(z.string(), 'svc-identity:trade.desk.settings (key)'),
        chartWidgetSettings: z
          .object({
            timeInterval: z
              .object({
                duration: sourced(z.number().int(), 'svc-identity:trade.desk.settings chart interval'),
                durationType: sourced(z.string(), 'svc-identity:trade.desk.settings chart interval'),
              })
              .strict(),
            fitDataEnabled: absent('not-offered', 'bool'),
            fitDataIncludesOrders: absent('not-offered', 'bool'),
            fitDataIncludesPositions: absent('not-offered', 'bool'),
            fitDataIncludesIndicators: absent('not-offered', 'bool'),
            chartType: sourced(z.string(), 'svc-identity:trade.desk.settings chart look.mode'),
            snapToDataEnabled: sourced(z.boolean(), 'svc-identity:trade.desk.settings chart look.snap'),
            drawingModeEnabled: absent('not-offered', 'bool'),
            streamData: absent('not-offered', 'string'),
            marketCollapsed: absent('not-offered', 'bool'),
            yAxisScaling: absent('not-offered', 'string'),
            dateRange: absent('not-offered', 'string'),
            priceType: absent('not-offered', 'string'),
            fitDataIncludesComparisons: absent('not-offered', 'bool'),
            showLinkedDerivative: absent('not-offered', 'bool'),
            activeIndicatorTemplateId: absent('not-offered', 'string'),
            drawingsMigrated: absent('not-offered', 'bool'),
            drawingsHidden: absent('not-offered', 'bool'),
            signalIndicatorGroupId: absent('not-offered', 'uuid'),
            fitDataIncludesAlerts: absent('not-offered', 'bool'),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/scanner/scans */
export const scannerScansResponse = z
  .object({
    scans: z.array(
      z
        .object({
          id: sourced(z.string(), 'svc-identity:trade.screens saved screen id'),
          conversationId: absent('not-offered', 'string'),
          title: sourced(z.string(), 'svc-identity:trade.screens saved screen name'),
          activeScanConfiguration: z
            .object({
              id: absent('not-offered', 'uuid'),
              version: absent('not-offered', 'string'),
              scanId: absent('not-offered', 'uuid'),
              columns: z.array(
                z
                  .object({
                    dxScanExpression: absent('not-offered', 'string'),
                    columnId: absent('not-offered', 'uuid'),
                    visibility: absent('not-offered', 'bool'),
                    dataType: absent('not-offered', 'string'),
                    displayName: absent('not-offered', 'string'),
                    columnType: absent('not-offered', 'string'),
                    underlyingFilterValues: absent('not-offered', 'list'),
                    interval: absent('not-offered', 'string').optional(),
                    plot: absent('not-offered', 'string').optional(),
                    length: absent('not-offered', 'int').optional(),
                  })
                  .strict(),
              ),
              scanQuery: absent('not-offered', 'string'),
              filters: absent('not-offered', 'list'),
              sortingColumnId: absent('not-offered', 'uuid'),
              sortingDirection: absent('not-offered', 'string'),
              frontendLimit: absent('not-offered', 'int'),
            })
            .strict(),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/scanner/{scanId}/results */
export const scannerResultsResponse = z
  .object({
    scan: z
      .object({
        id: sourced(z.string(), 'svc-identity:trade.screens saved screen id'),
        conversationId: absent('not-offered', 'string'),
        title: sourced(z.string(), 'svc-identity:trade.screens saved screen name'),
        activeScanConfiguration: z
          .object({
            id: absent('not-offered', 'uuid'),
            version: absent('not-offered', 'string'),
            scanId: absent('not-offered', 'uuid'),
            columns: z.array(
              z
                .object({
                  dxScanExpression: absent('not-offered', 'string'),
                  columnId: absent('not-offered', 'uuid'),
                  visibility: absent('not-offered', 'bool'),
                  dataType: absent('not-offered', 'string'),
                  displayName: absent('not-offered', 'string'),
                  columnType: absent('not-offered', 'string'),
                  underlyingFilterValues: absent('not-offered', 'list'),
                  interval: absent('not-offered', 'string').optional(),
                  plot: absent('not-offered', 'string').optional(),
                  length: absent('not-offered', 'int').optional(),
                })
                .strict(),
            ),
            scanQuery: absent('not-offered', 'string'),
            filters: absent('not-offered', 'list'),
            sortingColumnId: absent('not-offered', 'uuid'),
            sortingDirection: absent('not-offered', 'string'),
            frontendLimit: absent('not-offered', 'int'),
          })
          .strict(),
      })
      .strict(),
    results: z
      .object({
        rows: absent('not-offered', 'list'),
        totalItems: absent('not-offered', 'int'),
      })
      .strict(),
  })
  .strict();

/** GET /desk/v1/scanner/presets — not served: not-offered (the screener's presets are its own client list) */
export const scannerPresetsResponse = z
  .object({
    scanConfigurationPresets: z.array(
      z
        .object({
          presetType: absent('not-offered', 'string'),
          name: absent('not-offered', 'string'),
          description: absent('not-offered', 'string'),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/scanner/filter-specs — not served: not-offered (the screener's filters are its own client list) */
export const scannerFilterSpecsResponse = z
  .object({
    filterSpecs: z.array(
      z
        .object({
          specId: absent('not-offered', 'string'),
          displayName: absent('not-offered', 'string'),
          supportedPredicates: z.array(absent('not-offered', 'string')),
          supportedInputs: z.array(
            z
              .object({
                intervalInput: z
                  .object({
                    intervals: z.array(
                      z
                        .object({
                          displayValue: absent('not-offered', 'string'),
                          filterValue: absent('not-offered', 'string'),
                        })
                        .strict(),
                    ),
                  })
                  .strict()
                  .optional(),
                plotInput: z
                  .object({
                    values: z.array(
                      z
                        .object({
                          displayValue: absent('not-offered', 'string'),
                          filterValue: absent('not-offered', 'string'),
                        })
                        .strict(),
                    ),
                  })
                  .strict()
                  .optional(),
                lengthInput: z
                  .object({
                    lengths: z.array(absent('not-offered', 'int')),
                  })
                  .strict()
                  .optional(),
              })
              .strict(),
          ),
          customValue: z
            .object({
              valueType: absent('not-offered', 'string'),
              options: z.array(absent('not-offered', 'string')),
              unitType: absent('not-offered', 'string'),
              hasUnit: absent('not-offered', 'bool'),
            })
            .strict(),
          defaultValue: z
            .object({
              filterType: absent('not-offered', 'string'),
              predicate: absent('not-offered', 'string'),
              values: z.array(absent('not-offered', 'string')),
              interval: absent('not-offered', 'string').optional(),
              plot: absent('not-offered', 'string').optional(),
              displayTitle: absent('not-offered', 'string'),
              filterId: absent('not-offered', 'string'),
              underlyingDataType: absent('not-offered', 'string'),
              length: absent('not-offered', 'int').optional(),
            })
            .strict(),
          presets: z.array(
            z
              .object({
                title: absent('not-offered', 'string'),
                description: absent('not-offered', 'string'),
                presetValue: z
                  .object({
                    filterType: absent('not-offered', 'string'),
                    predicate: absent('not-offered', 'string'),
                    values: z.array(absent('not-offered', 'string')),
                    interval: absent('not-offered', 'string').optional(),
                    displayTitle: absent('not-offered', 'string'),
                    filterId: absent('not-offered', 'string'),
                    underlyingDataType: absent('not-offered', 'string'),
                    length: absent('not-offered', 'int').optional(),
                    plot: absent('not-offered', 'string').optional(),
                  })
                  .strict(),
              })
              .strict(),
          ),
          filterType: absent('not-offered', 'string'),
          filterGroup: z.array(absent('not-offered', 'string')),
        })
        .strict(),
    ),
  })
  .strict();

/** GET /desk/v1/markets/halts */
export const marketsHaltsResponse = absent('unrecorded', 'body');

/** GET /desk/v1/news/{instrumentId} — not served: not-offered (no news feed in our back end) */
export const newsInstrumentFeedResponse = absent('not-offered', 'body');

/** GET /desk/v1/markets/{instrumentId}/warnings — not served: equities-only (stock-listing warnings) */
export const marketsWarningsResponse = absent('equities-only', 'body');

/** GET /desk/v1/orders/expiry — not served: not-offered (our good-till-cancelled orders do not expire) */
export const ordersExpiryResponse = absent('not-offered', 'body');

/** GET /desk/v1/options/positions/aggregated — not served: equities-only (options on listed stocks; recorded empty) */
export const optionsAggregatePositionsResponse = absent('equities-only', 'body');

/** GET /desk/v1/options/positions/strategies — not served: equities-only (options on listed stocks; recorded empty) */
export const optionsStrategyPositionsResponse = absent('equities-only', 'body');

/** GET /desk/v1/account/assistant-agreement — not served: not-offered (no assistant digest to agree to) */
export const accountAssistantAgreementResponse = absent('not-offered', 'body');

/** The 75 routes the desk design lists, in our names. */
export const DESK_ROUTES = [
  {
    id: 'accounts.list',
    method: 'GET',
    path: '/desk/v1/accounts',
    params: [],
    query: ['defaultToAllAccounts', 'includeManaged', 'includeMultipleIndividual'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: {
      kind: 'venue',
      ref: 'hyperliquid:clearinghouseState',
      note: 'cash, margin, instant-deposit and option-level fields describe a stock brokerage account',
    },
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
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState', note: 'day-trade and margin-subscription breakdown rows' },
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
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState', note: 'pending deposits, rewards and tokenized-stock holds' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/account-summary' },
    response: accountsCashBuyingPowerResponse,
  },
  {
    id: 'accounts.optionsBuyingPower',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/buying-power/options',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: accountsOptionsBuyingPowerResponse,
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
    query: ['productIds'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'listed-futures', note: 'exchange-listed dated futures; our perps have no expiry' },
    mapping: { label: 'none', reason: 'listed-futures' },
    response: listedFuturesContractsResponse,
  },
  {
    id: 'listedFutures.marginRequirement',
    method: 'GET',
    path: '/desk/v1/listed-futures/margin',
    params: [],
    query: ['accountType', 'contractId', 'marginType'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'listed-futures', note: 'no stored body; exchange-listed futures' },
    mapping: { label: 'none', reason: 'listed-futures' },
    response: listedFuturesMarginRequirementResponse,
  },
  {
    id: 'listedFutures.products',
    method: 'GET',
    path: '/desk/v1/listed-futures/products',
    params: [],
    query: ['productIds'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'listed-futures', note: 'exchange-listed futures products' },
    mapping: { label: 'none', reason: 'listed-futures' },
    response: listedFuturesProductsResponse,
  },
  {
    id: 'listedFutures.sessions',
    method: 'GET',
    path: '/desk/v1/listed-futures/{productId}/sessions/{date}',
    params: ['productId', 'date'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'listed-futures', note: 'no stored body; perps trade continuously' },
    mapping: { label: 'none', reason: 'listed-futures' },
    response: listedFuturesSessionsResponse,
  },
  {
    id: 'charts.indicatorGroups',
    method: 'GET',
    path: '/desk/v1/charts/indicator-groups',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: {
      kind: 'none',
      reason: 'not-offered',
      note: "indicator scripts are the recording's; our chart computes its own indicators client-side",
    },
    mapping: { label: 'none', reason: 'not-offered' },
    response: chartsIndicatorGroupsResponse,
  },
  {
    id: 'accounts.derivativesFlags',
    method: 'GET',
    path: '/desk/v1/accounts/derivatives-flags',
    params: [],
    query: ['clearingAccountNumber'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState', note: 'event contracts are not offered' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/positions' },
    response: accountsDerivativesFlagsResponse,
  },
  {
    id: 'desk.feedConfig',
    method: 'GET',
    path: '/desk/v1/desk/feed-config',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: {
      kind: 'none',
      reason: 'live-feed',
      note: "names the recording's market-data vendors per asset class; our feed is the venue's",
    },
    mapping: { label: 'none', reason: 'live-feed' },
    response: deskFeedConfigResponse,
  },
  {
    id: 'desk.performanceConfig',
    method: 'GET',
    path: '/desk/v1/desk/performance-config',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'vendor-internal', note: 'client tuning constant' },
    mapping: { label: 'none', reason: 'vendor-internal' },
    response: deskPerformanceConfigResponse,
  },
  {
    id: 'desk.refresh',
    method: 'GET',
    path: '/desk/v1/desk/refresh',
    params: [],
    query: ['appChannel', 'downloadedDate', 'version'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'vendor-internal', note: "forced-reload signal of the recording's deploys" },
    mapping: { label: 'none', reason: 'vendor-internal' },
    response: deskRefreshResponse,
  },
  {
    id: 'accounts.ledgerAccounts',
    method: 'GET',
    path: '/desk/v1/accounts/ledger',
    params: [],
    query: ['clearingAccountNumber'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'clearing-book account list' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: accountsLedgerAccountsResponse,
  },
  {
    id: 'accounts.aggregatedPositions',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/positions/aggregated',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'unrecorded', note: 'no stored body' },
    mapping: { label: 'none', reason: 'unrecorded' },
    response: accountsAggregatedPositionsResponse,
  },
  {
    id: 'accounts.costBasis',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/cost-basis',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'unrecorded', note: 'no stored body' },
    mapping: { label: 'none', reason: 'unrecorded' },
    response: accountsCostBasisResponse,
  },
  {
    id: 'accounts.futuresEligibility',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/futures-eligibility',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'listed-futures', note: 'eligibility for exchange-listed futures' },
    mapping: { label: 'none', reason: 'listed-futures' },
    response: accountsFuturesEligibilityResponse,
  },
  {
    id: 'accounts.spotHoldings',
    method: 'GET',
    path: '/desk/v1/accounts/spot-holdings',
    params: [],
    query: ['clearingAccountNumber', 'nonzero'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:spotClearinghouseState', note: 'the recorded list is empty, so no row shape is typed' },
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
    source: { kind: 'venue', ref: 'hyperliquid:spotMeta', note: 'brand colours, fee tiers and retirement-account tradability' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/markets' },
    response: marketsSpotPairsResponse,
  },
  {
    id: 'telemetry.ids',
    method: 'GET',
    path: '/desk/v1/telemetry/ids',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'telemetry', note: 'third-party analytics ids' },
    mapping: { label: 'none', reason: 'telemetry' },
    response: telemetryIdsResponse,
  },
  {
    id: 'watchlists.list',
    method: 'GET',
    path: '/desk/v1/watchlists',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences.watchlistsFor', note: 'sharing, emoji icons and hero images' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.watchlists)' },
    response: watchlistsListResponse,
  },
  {
    id: 'watchlists.items',
    method: 'GET',
    path: '/desk/v1/watchlists/items',
    params: [],
    query: ['listId'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences.watchlistsFor', note: 'futures ranking and margin columns' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.watchlists) + GET /api/v1/venue/tickers' },
    response: watchlistsItemsResponse,
  },
  {
    id: 'watchlists.listItems',
    method: 'GET',
    path: '/desk/v1/watchlists/{watchlistId}/items',
    params: ['watchlistId'],
    query: ['fields', 'ownerType'],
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
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'vendor-internal', note: "the recording's remote feature switches" },
    mapping: { label: 'none', reason: 'vendor-internal' },
    response: deskKillswitchesResponse,
  },
  {
    id: 'accounts.derivativesBuyingPower',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/buying-power/derivatives',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState', note: 'swaps and prediction-market transfers' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/account-summary' },
    response: accountsDerivativesBuyingPowerResponse,
  },
  {
    id: 'desk.uxFlags',
    method: 'GET',
    path: '/desk/v1/desk/ux-flags',
    params: [],
    query: ['flags'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'vendor-internal', note: "the recording's onboarding flags" },
    mapping: { label: 'none', reason: 'vendor-internal' },
    response: deskUxFlagsResponse,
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
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.layouts', note: 'layout icons, versions and hotkey focus' },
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
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.settings', note: 'stock sessions and trailing-stop units' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.settings)' },
    response: deskSettingsResponse,
  },
  {
    id: 'desk.widgetSettings',
    method: 'GET',
    path: '/desk/v1/desk/widget-settings',
    params: [],
    query: ['widgetIds'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.settings (table sorts)' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.settings)' },
    response: deskWidgetSettingsResponse,
  },
  {
    id: 'desk.chartSettings',
    method: 'GET',
    path: '/desk/v1/desk/widget-types/chart/settings',
    params: [],
    query: ['appType'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: {
      kind: 'service',
      ref: 'svc-identity:trade.desk.settings chart look and switches',
      note: 'indicator templates, drawing tools and stock sessions',
    },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.settings)' },
    response: deskChartSettingsResponse,
  },
  {
    id: 'desk.ladderSettings',
    method: 'GET',
    path: '/desk/v1/desk/widget-types/ladder/settings',
    params: [],
    query: ['appType'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-identity:preferences trade.desk.settings (order defaults)', note: 'stock sessions' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.desk.settings)' },
    response: deskLadderSettingsResponse,
  },
  {
    id: 'charts.comparisons',
    method: 'GET',
    path: '/desk/v1/charts/comparisons',
    params: [],
    query: ['widgetId'],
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
    query: ['instrumentId', 'instrumentType', 'widgetId'],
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
    query: ['activeInstrumentsOnly', 'ids'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:meta', note: 'IPO, short-selling, tax and listing fields' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/markets' },
    response: marketsInstrumentsResponse,
  },
  {
    id: 'markets.shortAvailability',
    method: 'GET',
    path: '/desk/v1/markets/{instrumentId}/short-availability',
    params: ['instrumentId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'stock borrow fee and inventory; perps short freely' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: marketsShortAvailabilityResponse,
  },
  {
    id: 'desk.experiment',
    method: 'GET',
    path: '/desk/v1/desk/experiments/{experimentId}',
    params: ['experimentId'],
    query: ['appVersion', 'names', 'platform', 'trigger'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'vendor-internal', note: "the recording's A/B experiments" },
    mapping: { label: 'none', reason: 'vendor-internal' },
    response: deskExperimentResponse,
  },
  {
    id: 'accounts.marginEligibility',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/margin-eligibility',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'stock margin upgrade' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: accountsMarginEligibilityResponse,
  },
  {
    id: 'accounts.marginUpgradeRestrictions',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/margin-upgrade-restrictions',
    params: ['accountId'],
    query: [],
    statuses: [400],
    errors: ['unauthorized', 'rateLimited', 'notOffered', 'invalid'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'stock margin upgrade; recorded only as a 400' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: accountsMarginUpgradeRestrictionsResponse,
  },
  {
    id: 'markets.earnings',
    method: 'GET',
    path: '/desk/v1/markets/earnings',
    params: [],
    query: ['instrument'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'company earnings' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: marketsEarningsResponse,
  },
  {
    id: 'markets.shortSaleRestriction',
    method: 'GET',
    path: '/desk/v1/markets/short-sale-restriction',
    params: [],
    query: ['ids'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'short-sale restriction rule' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: marketsShortSaleRestrictionResponse,
  },
  {
    id: 'markets.stats',
    method: 'GET',
    path: '/desk/v1/markets/{instrumentId}/stats',
    params: ['instrumentId'],
    query: ['includeInactive'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:metaAndAssetCtxs', note: 'company facts, dividends and ratios' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/tickers + GET /api/v1/venue/chart-candles' },
    response: marketsStatsResponse,
  },
  {
    id: 'options.quotes',
    method: 'GET',
    path: '/desk/v1/options/quotes',
    params: [],
    query: ['ids', 'includeAllSessions'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: optionsQuotesResponse,
  },
  {
    id: 'options.chainStats',
    method: 'GET',
    path: '/desk/v1/options/chains/{chainId}/stats',
    params: ['chainId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: optionsChainStatsResponse,
  },
  {
    id: 'markets.quotes',
    method: 'GET',
    path: '/desk/v1/markets/quotes',
    params: [],
    query: ['bounds', 'ids', 'includeInactive'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: {
      kind: 'service',
      ref: "svc-trade:venue tickers (GET /venue/tickers: the venue's book and tape, read by svc-trade)",
      note: 'extended-hours prices, adjusted closes and stock price sources',
    },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/tickers + GET /api/v1/venue/market-states' },
    response: marketsQuotesResponse,
  },
  {
    id: 'markets.streamTicket',
    method: 'GET',
    path: '/desk/v1/markets/stream-ticket',
    params: [],
    query: ['sessionId', 'sessionType'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'auth', note: 'our market stream is public and needs no per-session token' },
    mapping: { label: 'none', reason: 'auth' },
    response: marketsStreamTicketResponse,
  },
  {
    id: 'markets.hours',
    method: 'GET',
    path: '/desk/v1/markets/{marketId}/hours/{date}',
    params: ['marketId', 'date'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'ours: the venue trades continuously', note: 'exchange sessions, extended hours and FX hours' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/market-states' },
    response: marketsHoursResponse,
  },
  {
    id: 'alerts.history',
    method: 'GET',
    path: '/desk/v1/alerts/history',
    params: [],
    query: ['pageSize'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-notify:alerts', note: 'unread counter' },
    mapping: { label: 'ours', call: 'tRPC svc-notify notify.alertTriggers' },
    response: alertsHistoryResponse,
  },
  {
    id: 'alerts.list',
    method: 'GET',
    path: '/desk/v1/alerts',
    params: [],
    query: ['assetClass', 'assetId'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-notify:alerts', note: 'futures contract status and levels' },
    mapping: { label: 'ours', call: 'tRPC svc-notify notify.alerts' },
    response: alertsListResponse,
  },
  {
    id: 'notices.stack',
    method: 'GET',
    path: '/desk/v1/notices',
    params: [],
    query: ['location'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'service', ref: 'svc-notify:notices', note: 'mobile images, animations and templates' },
    mapping: { label: 'ours', call: 'tRPC svc-notify notify.notices' },
    response: noticesStackResponse,
  },
  {
    id: 'options.rateIntervals',
    method: 'GET',
    path: '/desk/v1/options/rate-intervals',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options pricing inputs for listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: optionsRateIntervalsResponse,
  },
  {
    id: 'options.chains',
    method: 'GET',
    path: '/desk/v1/options/chains',
    params: [],
    query: ['ids'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: optionsChainsResponse,
  },
  {
    id: 'options.instruments',
    method: 'GET',
    path: '/desk/v1/options/instruments',
    params: [],
    query: ['chainId', 'expirationDates', 'pageSize', 'state'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: optionsInstrumentsResponse,
  },
  {
    id: 'options.settings',
    method: 'GET',
    path: '/desk/v1/options/settings/{accountId}',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: optionsSettingsResponse,
  },
  {
    id: 'options.orders',
    method: 'GET',
    path: '/desk/v1/options/orders',
    params: [],
    query: ['accountNumber', 'createdAtGte'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks; recorded empty' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: optionsOrdersResponse,
  },
  {
    id: 'options.positions',
    method: 'GET',
    path: '/desk/v1/options/positions',
    params: [],
    query: ['accountNumbers', 'nonzero'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'options on listed stocks; recorded empty' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: optionsPositionsResponse,
  },
  {
    id: 'options.upgradePrompt',
    method: 'GET',
    path: '/desk/v1/options/upgrade-prompt',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'options-level upgrade prompt' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: optionsUpgradePromptResponse,
  },
  {
    id: 'orders.preflight',
    method: 'GET',
    path: '/desk/v1/orders/preflight',
    params: [],
    query: ['accountNumber', 'instrument'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: "stock order checks; our check before an order is sent is svc-trade's own" },
    mapping: { label: 'none', reason: 'equities-only' },
    response: ordersPreflightResponse,
  },
  {
    id: 'portfolio.chart',
    method: 'GET',
    path: '/desk/v1/portfolio/{accountId}/chart',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: 'a styled chart document; our portfolio history is typed in portfolio.summary' },
    mapping: { label: 'none', reason: 'not-offered' },
    response: portfolioChartResponse,
  },
  {
    id: 'portfolio.summary',
    method: 'GET',
    path: '/desk/v1/portfolio/summary',
    params: [],
    query: ['clearingAccountNumber', 'assetClasses', 'metrics', 'spans'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:portfolio + clearinghouseState', note: 'stock, option, bond and fund market values' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/account-summary + GET /api/v1/venue/account-history' },
    response: portfolioSummaryResponse,
  },
  {
    id: 'positions.list',
    method: 'GET',
    path: '/desk/v1/positions',
    params: [],
    query: ['accountNumber', 'nonzero'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState', note: 'the recorded list is empty, so no row shape is typed' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/positions' },
    response: positionsListResponse,
  },
  {
    id: 'positions.get',
    method: 'GET',
    path: '/desk/v1/positions/{accountId}/{instrumentId}',
    params: ['accountId', 'instrumentId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: { kind: 'venue', ref: 'hyperliquid:clearinghouseState', note: 'share holds, IPO allocations, tax lots and clearing figures' },
    mapping: { label: 'ours', call: 'GET /api/v1/venue/positions' },
    response: positionsGetResponse,
  },
  {
    id: 'orders.buyingPowerImpact',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/buying-power/impact',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'recorded empty; stock margin impact' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: ordersBuyingPowerImpactResponse,
  },
  {
    id: 'accounts.intradayBuyingPower',
    method: 'GET',
    path: '/desk/v1/accounts/{accountId}/buying-power/intraday',
    params: ['accountId'],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'brokerage-account', note: 'pattern-day-trader state' },
    mapping: { label: 'none', reason: 'brokerage-account' },
    response: accountsIntradayBuyingPowerResponse,
  },
  {
    id: 'social.member',
    method: 'GET',
    path: '/desk/v1/social/member',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'social', note: 'social trading is not offered' },
    mapping: { label: 'none', reason: 'social' },
    response: socialMemberResponse,
  },
  {
    id: 'social.profile',
    method: 'GET',
    path: '/desk/v1/social/profile',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'social', note: 'social trading is not offered' },
    mapping: { label: 'none', reason: 'social' },
    response: socialProfileResponse,
  },
  {
    id: 'account.subscriptions',
    method: 'GET',
    path: '/desk/v1/account/subscriptions',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: 'paid membership' },
    mapping: { label: 'none', reason: 'not-offered' },
    response: accountSubscriptionsResponse,
  },
  {
    id: 'account.user',
    method: 'GET',
    path: '/desk/v1/account/user',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: {
      kind: 'service',
      ref: 'svc-identity:me',
      note: 'legal names and identity documents stay with sign-in and identity verification',
    },
    mapping: { label: 'ours', call: 'tRPC svc-identity profile.get' },
    response: accountUserResponse,
  },
  {
    id: 'account.address',
    method: 'GET',
    path: '/desk/v1/account/address',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'auth', note: 'residential address is held by identity verification, never served to the desk' },
    mapping: { label: 'none', reason: 'auth' },
    response: accountAddressResponse,
  },
  {
    id: 'orders.recent',
    method: 'GET',
    path: '/desk/v1/orders/recent',
    params: [],
    query: ['clearingAccountNumber'],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'venueUnavailable'],
    source: {
      kind: 'venue',
      ref: 'hyperliquid:frontendOpenOrders + historicalOrders',
      note: 'stock sessions, pegs and advanced-order trees',
    },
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
    source: { kind: 'service', ref: 'svc-identity:trade.screens', note: 'scan expressions and conversations' },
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
    source: { kind: 'service', ref: 'svc-identity:trade.screens', note: 'scan expressions and conversations' },
    mapping: { label: 'ours', call: 'tRPC svc-identity preferences.get (trade.screens) + GET /api/v1/venue/tickers' },
    response: scannerResultsResponse,
  },
  {
    id: 'scanner.presets',
    method: 'GET',
    path: '/desk/v1/scanner/presets',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: "the screener's presets are its own client list" },
    mapping: { label: 'none', reason: 'not-offered' },
    response: scannerPresetsResponse,
  },
  {
    id: 'scanner.filterSpecs',
    method: 'GET',
    path: '/desk/v1/scanner/filter-specs',
    params: [],
    query: [],
    statuses: [200],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: "the screener's filters are its own client list" },
    mapping: { label: 'none', reason: 'not-offered' },
    response: scannerFilterSpecsResponse,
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
    response: marketsHaltsResponse,
  },
  {
    id: 'news.instrumentFeed',
    method: 'GET',
    path: '/desk/v1/news/{instrumentId}',
    params: ['instrumentId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'not-offered', note: 'no news feed in our back end' },
    mapping: { label: 'none', reason: 'not-offered' },
    response: newsInstrumentFeedResponse,
  },
  {
    id: 'markets.warnings',
    method: 'GET',
    path: '/desk/v1/markets/{instrumentId}/warnings',
    params: ['instrumentId'],
    query: [],
    statuses: [],
    errors: ['unauthorized', 'rateLimited', 'notOffered'],
    source: { kind: 'none', reason: 'equities-only', note: 'stock-listing warnings' },
    mapping: { label: 'none', reason: 'equities-only' },
    response: marketsWarningsResponse,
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
    response: ordersExpiryResponse,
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
    response: optionsAggregatePositionsResponse,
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
    response: optionsStrategyPositionsResponse,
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
    response: accountAssistantAgreementResponse,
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
