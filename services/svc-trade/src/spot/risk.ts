import { isScheduleOpen, nextScheduleTransition } from '@intafaced/contracts/instruments';
import { formatAmount, mul, mulBps, type Amount } from '@intafaced/ledger-client';
import { assertDatedFuturesTradable } from '../futures/dated-futures.js';
import { FUTURES_DISABLED, readTradePlanes } from '../futures/plane-capabilities.js';
import { assertFxHolidayNamedDegrade, assertFxSeparateFromSpot } from './fx-product.js';
import { assertKnownAssetClass, requireTradingSchedule } from './instrument-enums.js';
import { TradeError, type Market, type OrderSide, type OrderType } from './types.js';

const SUPPORTED_TYPES: ReadonlySet<string> = new Set<OrderType>(['market', 'limit']);

export interface TradableOptions {
  readonly futuresEnabled?: boolean;
  readonly optionsSettlementLawStamped?: boolean;
  readonly now?: Date;
}

export function assertTradable(market: Market, options: TradableOptions = {}): void {
  assertKnownAssetClass(market);
  if (market.kind === 'futures') {
    const published = readTradePlanes(process.env).futures;
    const futuresOn = options.futuresEnabled !== undefined ? options.futuresEnabled === true : published.enabled;
    if (!futuresOn) {
      throw new TradeError(
        `${market.symbol} is a futures market and futures trading is not enabled on this deployment (TRADE_FUTURES_ENABLED)`,
        published.reason ?? FUTURES_DISABLED,
      );
    }
    assertDatedFuturesTradable(market, { now: options.now });
  } else if (market.kind === 'options') {
    if (market.paper === true) {
    } else if (options.optionsSettlementLawStamped !== true) {
      throw new TradeError(
        `${market.symbol} is a live options market and settlement asset law is unpublished — refuse rather than invent the settlement asset`,
        'trade.unsettled_asset_class_listing',
      );
    } else {
      throw new TradeError(
        `${market.symbol} is a live options market — paper engine only; live settlement is unpublished`,
        'trade.market_kind_unsupported',
      );
    }
  } else if (market.kind !== 'spot') {
    throw new TradeError(
      `${market.symbol} is a ${market.kind} market — this service serves trade.spot only`,
      'trade.market_kind_unsupported',
    );
  }
  if (market.status !== 'active') {
    throw new TradeError(`${market.symbol} is ${market.status}, not accepting orders`, 'trade.market_not_tradable');
  }
}

export { assertKnownAssetClass } from './instrument-enums.js';

export function assertSpotSurface(market: Market, surface: string): void {
  if (market.kind !== 'spot') {
    throw new TradeError(`${market.symbol} is a ${market.kind} market — ${surface} serves spot only`, 'trade.market_kind_unsupported');
  }
  assertFxSeparateFromSpot(market, surface);
}

export { assertSettlementRails } from './forex-settlement.js';

export function assertMarketOpen(market: Market, at: Date): void {
  const schedule = requireTradingSchedule(market);
  assertFxHolidayNamedDegrade(market, at, schedule);

  if (isScheduleOpen(schedule, at)) return;

  const next = nextScheduleTransition(schedule, at);
  throw new TradeError(
    next?.open
      ? `${market.symbol} is closed — the ${market.assetClass} session reopens at ${next.at.toISOString()}`
      : `${market.symbol} is closed`,
    'trade.market_closed',
  );
}

export function assertOutsideOpeningWindow(market: Pick<Market, 'symbol' | 'openingWindowEndsAt'>, type: string, at: Date): void {
  const ends = market.openingWindowEndsAt;
  if (!(ends instanceof Date) || Number.isNaN(ends.getTime()) || at.getTime() >= ends.getTime()) return;
  if (type === 'limit') return;
  throw new TradeError(
    `${market.symbol} is in its opening window until ${ends.toISOString()}: only limit orders are taken`,
    'trade.opening_window',
  );
}

export function assertZoneOrder(
  market: Pick<Market, 'symbol' | 'quoteAsset' | 'zone' | 'zoneOrderCap'>,
  order: { readonly type: string; readonly price: Amount | null; readonly qty: Amount },
): void {
  if (market.zone !== 'higher_risk') return;
  const cap = market.zoneOrderCap;
  if (cap == null) {
    throw new TradeError(
      `${market.symbol} is in the higher-risk zone and its order cap is not set: no order is taken`,
      'trade.zone_setting_unset',
    );
  }
  const { type, price, qty } = order;
  if (type !== 'limit' || price === null) {
    throw new TradeError(`${market.symbol} is in the higher-risk zone: only limit orders are taken`, 'trade.higher_risk_zone');
  }
  const value = mul(price, qty, 'ceil');
  if (value > cap) {
    throw new TradeError(
      `order value ${formatAmount(value)} ${market.quoteAsset} is over the higher-risk zone cap of ${formatAmount(cap)} ${market.quoteAsset}`,
      'trade.zone_cap_exceeded',
    );
  }
}

export function requireSupportedType(type: string): OrderType {
  if (!SUPPORTED_TYPES.has(type)) {
    throw new TradeError(`order type "${type}" is not accepted on spot markets yet`, 'trade.order_type_unsupported');
  }
  return type as OrderType;
}

export function assertQty(market: Market, qty: Amount): void {
  if (qty <= 0n) {
    throw new TradeError('quantity must be strictly positive', 'trade.invalid_qty');
  }
  if (qty % market.lotSize !== 0n) {
    throw new TradeError(`quantity must be a multiple of the ${formatAmount(market.lotSize)} lot size`, 'trade.invalid_qty');
  }
  if (qty < market.minQty) {
    throw new TradeError(`quantity is below the ${formatAmount(market.minQty)} minimum`, 'trade.invalid_qty');
  }
  if (market.maxQty !== null && qty > market.maxQty) {
    throw new TradeError(`quantity is above the ${formatAmount(market.maxQty)} maximum`, 'trade.invalid_qty');
  }
}

export function assertPrice(market: Market, price: Amount): void {
  if (price <= 0n) {
    throw new TradeError('price must be strictly positive', 'trade.invalid_price');
  }
  if (price % market.tickSize !== 0n) {
    throw new TradeError(`price must be a multiple of the ${formatAmount(market.tickSize)} tick size`, 'trade.invalid_price');
  }
}

export function assertNotional(market: Market, price: Amount, qty: Amount): void {
  const notional = mul(price, qty, 'floor');
  if (notional < market.minNotional) {
    throw new TradeError(
      `order value ${formatAmount(notional)} ${market.quoteAsset} is below the ${formatAmount(market.minNotional)} minimum`,
      'trade.below_min_notional',
    );
  }
}

export function holdFor(market: Market, side: OrderSide, price: Amount, qty: Amount): { assetId: string; amount: Amount } {
  return side === 'buy' ? { assetId: market.quoteAsset, amount: mul(price, qty, 'ceil') } : { assetId: market.baseAsset, amount: qty };
}

export function requireMarketSlippageCapBps(slippageCapBps: number | null | undefined): number {
  if (slippageCapBps == null || !Number.isInteger(slippageCapBps) || slippageCapBps < 1 || slippageCapBps > 5000) {
    throw new TradeError(
      'TRADE_MARKET_SLIPPAGE_CAP_BPS is unset or not an integer 1–5000 — refuse rather than invent a market-buy hold',
      'trade.slippage_cap_unset',
    );
  }
  return slippageCapBps;
}

export function protectionPriceFor(market: Market, bestAsk: Amount | null, slippageCapBps: number | null | undefined): Amount {
  const cap = requireMarketSlippageCapBps(slippageCapBps);
  if (bestAsk === null || bestAsk <= 0n) {
    throw new TradeError(`${market.symbol} has no ask to price a market buy against — place a limit order`, 'trade.no_reference_price');
  }

  const capped = bestAsk + mulBps(bestAsk, cap, 'ceil');
  const remainder = capped % market.tickSize;
  return remainder === 0n ? capped : capped + (market.tickSize - remainder);
}

export function sellProtectionPriceFor(market: Market, bestBid: Amount | null, slippageCapBps: number | null | undefined): Amount {
  if (slippageCapBps == null || !Number.isInteger(slippageCapBps) || slippageCapBps < 1 || slippageCapBps > 5000) {
    throw new TradeError(
      'market sell has no owner protection floor (TRADE_MARKET_SLIPPAGE_CAP_BPS unset) — refuse rather than send an unbounded sell',
      'trade.protection_unset',
    );
  }
  if (bestBid === null || bestBid <= 0n) {
    throw new TradeError(`${market.symbol} has no bid to floor a market sell against — place a limit order`, 'trade.no_reference_price');
  }
  const slipped = bestBid - mulBps(bestBid, slippageCapBps, 'floor');
  if (slipped <= 0n) {
    throw new TradeError(`${market.symbol} market-sell floor would be non-positive — place a limit order`, 'trade.protection_unset');
  }
  const remainder = slipped % market.tickSize;
  return remainder === 0n ? slipped : slipped + (market.tickSize - remainder);
}
