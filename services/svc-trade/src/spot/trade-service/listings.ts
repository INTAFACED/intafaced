import { formatAmount } from '@intafaced/ledger-client';
import { resolveOptionsListing } from '../options-listing.js';
import { resolveDatedFuturesListing } from '../../futures/dated-futures.js';
import { resolveFuturesFamily } from '../../futures/contract-family.js';
import { checkInsuranceFundedForListing } from '../../futures/insurance-listing-gate.js';
import { recordMarketStatusTransition } from '../../admin/status-history.js';
import { assertProductionUnsettledAssetClassListing } from '../forex-settlement.js';
import { toMarket, type MarketRow } from '../rows.js';
import { TradeError, type Market } from '../types.js';
import type { ListMarketInput, TradeServiceInternal } from '../trade-service.js';

export async function listMarket(svc: TradeServiceInternal, input: ListMarketInput): Promise<Market> {
  const assetClass = input.assetClass ?? 'crypto';
  const paper = input.paper === true;
  const status = input.status ?? 'active';
  const kind = input.kind ?? 'spot';
  const familyTerms = resolveFuturesFamily({
    kind,
    quoteAsset: input.quoteAsset,
    family: input.futuresFamily,
    settleAsset: input.futuresSettleAsset,
    configuredSettleAssets: svc.futuresSettleAssets,
    paper,
  });
  assertProductionUnsettledAssetClassListing({ assetClass, status, paper });
  const insuranceGate = await checkInsuranceFundedForListing({
    kind,
    status,
    paper,
    quoteAsset: input.quoteAsset,
    balance: (ref) => svc.ledger.balance(ref),
  });
  if (!insuranceGate.ok) {
    throw new TradeError(insuranceGate.reason, insuranceGate.code);
  }
  const optionTerms = resolveOptionsListing({
    kind,
    settlementAssetLawConfigured: svc.optionsSettlementAssetLaw,
    settlementFixingConfigured: svc.optionsSettlementFixing,
    optionType: input.optionType,
    optionStyle: input.optionStyle,
    strike: input.optionStrike,
    expiryAt: input.optionExpiryAt,
    paper,
  });
  const datedTerms = resolveDatedFuturesListing({
    kind,
    futuresContractStyle: input.futuresContractStyle,
    expiryAt: input.futuresExpiryAt,
    settlementFixingConfigured: svc.futuresSettlementFixing,
    paper,
  });
  const rows = await svc.sql<MarketRow[]>`
    INSERT INTO trade.markets (
      symbol, base_asset, quote_asset, kind, tick_size, lot_size,
      min_qty, max_qty, min_notional, status, maker_bps, taker_bps, listed_at,
      asset_class, schedule, display_name, paper,
      option_type, option_style, option_strike, option_expiry_at, settlement_fixing,
      futures_contract_style, futures_expiry_at, futures_settlement_fixing,
      futures_family, futures_settle_asset
    ) VALUES (
      ${input.symbol}, ${input.baseAsset}, ${input.quoteAsset}, ${kind},
      ${formatAmount(input.tickSize)}::numeric, ${formatAmount(input.lotSize)}::numeric,
      ${formatAmount(input.minQty)}::numeric,
      ${input.maxQty == null ? null : formatAmount(input.maxQty)}::numeric,
      ${formatAmount(input.minNotional)}::numeric,
      ${status}, ${input.makerBps}, ${input.takerBps}, now(),
      ${assetClass}, ${input.schedule ?? 'crypto-24x7'},
      ${input.displayName ?? input.symbol}, ${paper},
      ${optionTerms?.optionType ?? null},
      ${optionTerms?.optionStyle ?? null},
      ${optionTerms == null ? null : formatAmount(optionTerms.strike)}::numeric,
      ${optionTerms?.expiryAt ?? null},
      ${optionTerms?.settlementFixing ?? null},
      ${datedTerms?.style ?? null},
      ${datedTerms?.expiryAt ?? null},
      ${datedTerms?.settlementFixing ?? null},
      ${familyTerms?.family ?? null},
      ${familyTerms?.settleAsset ?? null}
    )
    ON CONFLICT (symbol) DO UPDATE SET updated_at = now()
    RETURNING id, symbol, base_asset, quote_asset, kind, tick_size, lot_size,
              min_qty, max_qty, min_notional, status, maker_bps, taker_bps, listed_at, opening_window_ends_at, zone, zone_order_cap,
              asset_class, schedule, paper,
              futures_contract_style, futures_expiry_at, futures_settlement_fixing,
              futures_family, futures_settle_asset, contract_size
  `;
  return toMarket(rows[0] as MarketRow);
}

export async function setMarketStatus(svc: TradeServiceInternal, marketId: string, status: Market['status']): Promise<Market> {
  const existing = await svc.sql<MarketRow[]>`
    SELECT id, symbol, base_asset, quote_asset, kind, tick_size, lot_size,
           min_qty, max_qty, min_notional, status, maker_bps, taker_bps, listed_at, opening_window_ends_at, zone, zone_order_cap,
           asset_class, schedule, paper,
           futures_contract_style, futures_expiry_at, futures_settlement_fixing,
           futures_family, futures_settle_asset, contract_size
      FROM trade.markets WHERE id = ${marketId}
  `;
  const current = existing[0];
  if (!current) throw new TradeError(`market ${marketId} not found`, 'trade.market_not_found');
  const currentMarket = toMarket(current);
  assertProductionUnsettledAssetClassListing({
    assetClass: current.asset_class,
    status,
    paper: currentMarket.paper,
  });
  const insuranceGate = await checkInsuranceFundedForListing({
    kind: currentMarket.kind,
    status,
    paper: currentMarket.paper,
    quoteAsset: currentMarket.quoteAsset,
    balance: (ref) => svc.ledger.balance(ref),
  });
  if (!insuranceGate.ok) {
    throw new TradeError(insuranceGate.reason, insuranceGate.code);
  }
  const rows = await svc.sql<MarketRow[]>`
    UPDATE trade.markets
       SET status = ${status},
           -- A delisting date belongs only to a delisted listing (markets_delists_at_ck).
           delists_at = CASE WHEN ${status} = 'delisted' THEN delists_at ELSE NULL END,
           updated_at = now()
     WHERE id = ${marketId}
    RETURNING id, symbol, base_asset, quote_asset, kind, tick_size, lot_size,
              min_qty, max_qty, min_notional, status, maker_bps, taker_bps, listed_at, opening_window_ends_at, zone, zone_order_cap,
              asset_class, schedule, paper,
              futures_contract_style, futures_expiry_at, futures_settlement_fixing,
              futures_family, futures_settle_asset, contract_size
  `;
  const row = rows[0];
  if (!row) throw new TradeError(`market ${marketId} not found`, 'trade.market_not_found');
  await recordMarketStatusTransition(svc.sql, { marketId, fromStatus: current.status, toStatus: status });
  return toMarket(row);
}
