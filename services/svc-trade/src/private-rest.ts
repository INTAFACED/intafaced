import type { VenueStatements } from './venue/venue-statements.js';
import type { VenueMarginSamples } from './venue/venue-margin-samples.js';
import { attachApiKeyRotationRoutes, type ApiKeyRotationClient } from './account/api-key-rotation-rest.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireScope, tradeTier, type Principal } from '@intafaced/auth';
import { attachStatementRoutes, type StatementRestDeps } from './statements/statement-rest.js';
import { attachCopyExportRoute } from './copy/copy-export-rest.js';
import { attachAlgoRestRoutes } from './algo/algo-rest.js';
import { checkAccess } from '@intafaced/config';
import type { Context, EdgeRequest } from '@intafaced/contracts';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { ZERO, add, div, formatAmount, mul, parseAmount, type AccountKind, type Amount, type Balance } from '@intafaced/ledger-client';
import { UNAUTHENTICATED, badRequest, badSymbol, permissionDenied, toCcxtError, type CcxtErrorResponse } from './ccxt-errors.js';
import { createOrderRequestSchema, type CreateOrderRequest, type MarketStateSnapshot } from '@intafaced/exchange-contract';
import { MARKETS_LIMIT_MAX, OpenOrdersLimitUnsetError } from './spot/trade-service.js';
import {
  discountedFeeBps,
  FEE_SCHEDULE_RESIDUAL,
  FeeScheduleError,
  publicFeeSchedule,
  publishedProductBps,
  REGULAR_FEE_TIER,
  type OwnerFeeSchedule,
} from './spot/fee-schedule.js';
import { TradeError, type FillRecord, type Market, type OrderAmendment, type OrderRecord, type OrderStatus } from './spot/types.js';
import { type StopTriggerStore } from './spot/stop-trigger-door.js';
import type { PlaceOrderInput } from './spot/paper-option-orders.js';
import { createBodyRefusal } from './create-body-refusal.js';
import type { OrderHold } from './spot/order-holds.js';
import type { EdgeTrust } from './edge-trust.js';
import type { OrderLink } from './spot/order-links.js';
import { privateRead, privateWith, privateWrite, publicRead } from './route-inventory.js';
import { attachRecurringRestRoutes } from './recurring/recurring-rest.js';
import type { RecurringBuys } from './recurring/recurring-buys.js';
import { attachUserVenueRoutes, type UserVenueRestDeps } from './venue/user-venue-rest.js';
import type { ActiveUsers } from './venue/active-users.js';
import type { VenueAdlAcks } from './venue/venue-adl-acks.js';
import { attachAgentAccountRoutes } from './venue/agent-account-rest.js';
import type { AgentActivity } from './venue/agent-order-calls.js';
import type { OwnAgentRebalance } from './venue/own-agent-rebalance.js';
import { attachOwnAgentTradingRoutes } from './venue/own-agent-trading-rest.js';
import { attachProtectionRoutes } from './venue/protections-rest.js';
import type { VenueProtections } from './venue/protections.js';
import { attachSpotConditionalRoutes } from './venue/spot-conditionals-rest.js';
import type { VenueSpotConditionals } from './venue/spot-conditionals.js';
import type { VenueAlgoOrders } from './venue/venue-algo.js';
import { attachLiveRunRoutes } from './quant/live-run/rest.js';
import type { LiveRuns } from './quant/live-run/live-runs.js';
import type { OwnAgentTrading } from './venue/own-agent-trading.js';
import type { AgentAccounts } from './venue/agent-account.js';
import type { AgentOrders } from './venue/agent-orders.js';
import type { UserVenueRouter } from './venue/venue-router.js';
import type { VenueSellQuotes } from './venue/venue-sell-quotes.js';
import type { VenueConverts } from './venue/venue-convert.js';

const MAX_HISTORY = 500;
const MAX_FILLS = 500;

const TRADE_ADMIN_ORDERS_LIMIT_UNSET = 'trade.admin_orders_limit_unset' as const;
const TRADE_ORDERS_CLOSED_LIMIT_UNSET = 'trade.orders_closed_limit_unset' as const;
const TRADE_ORDERS_OPEN_LIMIT_UNSET = 'trade.orders_open_limit_unset' as const;
const TRADE_ACCOUNT_TRADES_LIMIT_UNSET = 'trade.account_trades_limit_unset' as const;

const ORDER_ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PrivateRestDeps {
  apiKeyRotation?: ApiKeyRotationClient;
  edgeSecret?: string | undefined;
  edgeTrust?: EdgeTrust;
  serviceName: string;
  statements?: StatementRestDeps;
  copyExport?(principal: Principal, query: { followId?: string; from?: string; to?: string }): Promise<string>;
  recurring?: RecurringBuys | null;
  userVenue?: UserVenueRouter | null;
  userVenueSlippageCapBps?: number | null;
  userVenueSpreadLimitBps?: number | null;
  agentAccounts?: AgentAccounts | null;
  agentOrders?: AgentOrders | null;
  agentActivity?: AgentActivity | null;
  ownAgentTrading?: OwnAgentTrading | null;
  ownAgentRebalance?: OwnAgentRebalance | null;
  venueProtections?: VenueProtections | null;
  venueSpotConditionals?: VenueSpotConditionals | null;
  venueAlgo?: VenueAlgoOrders | null;
  liveRuns?: LiveRuns | null;
  venueSellQuotes?: VenueSellQuotes | null;
  venueConverts?: VenueConverts | null;
  venueStatements?: VenueStatements | null;
  venueDeskUsers?: Pick<ActiveUsers, 'touch'> | null;
  venueMarginSamples?: VenueMarginSamples | null;
  venueAdlAcks?: VenueAdlAcks | null;
  venueBuilderFees?: UserVenueRestDeps['builderFeesOf'];
  stopTriggers?: StopTriggerStore;
  ocoExits?: (orderIds: readonly string[]) => Promise<ReadonlyMap<string, OcoExitLegs>>;
  orderLinks?: (orderIds: readonly string[]) => Promise<ReadonlyMap<string, OrderLink>>;
  orderHolds?: (orders: readonly OrderRecord[]) => Promise<ReadonlyMap<string, OrderHold>>;
  findClientOrder?(
    principal: Principal,
    input: { symbol?: string; marketId?: string; clientOrderId?: string },
  ): Promise<OrderRecord | null>;
  openOrders(principal: Principal, marketId: string | undefined, limit: number): Promise<OrderRecord[]>;
  adminOpenOrders?(principal: Principal, limit: number): Promise<OrderRecord[]>;
  orderHistory(
    principal: Principal,
    input: {
      marketId?: string;
      limit: number;
      sinceMs?: number;
      untilMs?: number;
      side?: 'buy' | 'sell';
      status?: 'filled' | 'cancelled' | 'rejected' | 'expired';
      type?: ClosedOrderType;
      before?: string;
    },
  ): Promise<OrderRecord[]>;
  getOrder(principal: Principal, orderId: string): Promise<OrderRecord>;
  orderFills?(principal: Principal, orderId: string, limit: number): Promise<FillRecord[]>;
  ordersFills?(principal: Principal, orderIds: readonly string[]): Promise<ReadonlyMap<string, readonly FillRecord[]>>;
  orderAmendments?(principal: Principal, orderId: string): Promise<OrderAmendment[]>;
  myFills(principal: Principal, limit: number, marketId?: string, sinceMs?: number): Promise<FillRecord[]>;
  marketBySymbol(symbol: string): Promise<Market | null>;
  marketById(marketId: string): Promise<Market | null>;
  markets(limit: number): Promise<Market[]>;
  feeSchedule?: OwnerFeeSchedule;
  feeScheduleNow?: () => Promise<OwnerFeeSchedule>;
  feeTier?(userId: string, schedule: OwnerFeeSchedule): Promise<string>;
  feeDiscountBps?(userId: string): Promise<number>;
  now?: () => Date;
  lifecycleForMarket?(market: Market): MarketStateSnapshot | null | Promise<MarketStateSnapshot | null>;
  userBalances(userId: string): Promise<readonly Balance[]>;
  subAccountBalances?(subAccountId: string): Promise<readonly Balance[]>;
  hasOpenOwnPositions(principal: Principal): Promise<boolean>;
  placeOrder(principal: Principal, input: PlaceOrderInput): Promise<OrderRecord>;
  cancelOrder(principal: Principal, orderId: string): Promise<OrderRecord>;
}

const USED_KINDS: ReadonlySet<AccountKind> = new Set(['hold', 'escrow', 'stake', 'collateral']);

export function presentCcxtBalances(
  rows: readonly Balance[],
  now: Date = new Date(),
): {
  timestamp: number;
  datetime: string;
  balances: Record<string, { free: string; used: string; total: string }>;
} {
  const freeBy = new Map<string, bigint>();
  const usedBy = new Map<string, bigint>();

  for (const row of rows) {
    const asset = row.account.assetId;
    const kind = row.account.kind;
    if (kind === 'available') {
      freeBy.set(asset, (freeBy.get(asset) ?? 0n) + row.amount);
    } else if (USED_KINDS.has(kind)) {
      usedBy.set(asset, (usedBy.get(asset) ?? 0n) + row.amount);
    }
  }

  const assets = [...new Set([...freeBy.keys(), ...usedBy.keys()])].sort();
  const balances: Record<string, { free: string; used: string; total: string }> = {};
  for (const asset of assets) {
    const free = freeBy.get(asset) ?? 0n;
    const used = usedBy.get(asset) ?? 0n;
    balances[asset] = {
      free: formatAmount(free),
      used: formatAmount(used),
      total: formatAmount(free + used),
    };
  }

  const timestamp = now.getTime();
  return {
    timestamp,
    datetime: now.toISOString(),
    balances,
  };
}

export function toCcxtOrderStatus(status: OrderStatus): 'open' | 'closed' | 'canceled' | 'expired' | 'rejected' {
  switch (status) {
    case 'pending':
    case 'open':
      return 'open';
    case 'recovery_required':
      return 'open';
    case 'hold_unknown':
      return 'open';
    case 'filled':
      return 'closed';
    case 'cancelled':
      return 'canceled';
    case 'rejected':
      return 'rejected';
    case 'expired':
      return 'expired';
  }
}

export function presentCcxtOrderCost(order: OrderRecord, fills?: readonly Pick<FillRecord, 'quoteAmount'>[] | null): string | null {
  if (order.filledQty === 0n) return '0';
  if (fills === null) return null;
  if (fills !== undefined) {
    let total: Amount = ZERO;
    for (const f of fills) total = add(total, f.quoteAmount);
    return formatAmount(total);
  }
  const costBasis = order.price ?? (order.side === 'buy' ? order.protectionPrice : null);
  if (costBasis === null) return null;
  return formatAmount(mul(costBasis, order.filledQty));
}

export function presentCcxtOrderPaid(
  order: OrderRecord,
  fills: readonly Pick<FillRecord, 'qty' | 'quoteAmount' | 'feeAsset' | 'feeAmount'>[] | null,
): {
  cost: string | null;
  average: string | null;
  fee: { cost: string; currency: string } | null;
  fees: { cost: string; currency: string }[] | null;
} {
  if (order.filledQty === 0n) return { cost: '0', average: null, fee: null, fees: [] };
  if (fills === null) return { cost: null, average: null, fee: null, fees: null };
  let qty: Amount = ZERO;
  let cost: Amount = ZERO;
  const feeByAsset = new Map<string, Amount>();
  for (const f of fills) {
    qty = add(qty, f.qty);
    cost = add(cost, f.quoteAmount);
    feeByAsset.set(f.feeAsset, add(feeByAsset.get(f.feeAsset) ?? ZERO, f.feeAmount));
  }
  if (qty !== order.filledQty) return { cost: null, average: null, fee: null, fees: null };
  const fees = [...feeByAsset].map(([currency, amount]) => ({ cost: formatAmount(amount), currency }));
  return { cost: formatAmount(cost), average: formatAmount(div(cost, qty)), fee: fees.length === 1 ? fees[0]! : null, fees };
}

async function withPaid(
  deps: PrivateRestDeps,
  principal: Principal,
  orders: readonly OrderRecord[],
  log: { warn: (obj: object, msg: string) => void },
) {
  const filled = orders.filter((o) => o.filledQty !== 0n).map((o) => o.id);
  const fills =
    deps.ordersFills && filled.length > 0
      ? await deps.ordersFills(principal, filled).catch((err: unknown) => {
          log.warn({ err, orders: filled.length }, 'order fills read failed; the orders read states no cost');
          return null;
        })
      : undefined;
  return <W extends object>(order: OrderRecord, wire: W): W => {
    if (fills === undefined || order.filledQty === 0n) return wire;
    return { ...wire, ...presentCcxtOrderPaid(order, fills === null ? null : (fills.get(order.id) ?? [])) };
  };
}

async function withStopTriggers(deps: PrivateRestDeps, orders: readonly OrderRecord[]) {
  const ids = orders.map((o) => o.id);
  const triggers = deps.stopTriggers && orders.length > 0 ? await deps.stopTriggers.readMany(ids) : null;
  const fired = deps.stopTriggers && triggers && triggers.size > 0 ? await deps.stopTriggers.readFired(ids) : null;
  const markets = deps.stopTriggers && triggers && triggers.size > 0 ? await deps.stopTriggers.readStopMarkets(ids) : null;
  return <W extends { type: string; stopPrice: string | null }>(order: OrderRecord, wire: W): W => {
    const trigger = triggers?.get(order.id);
    if (!trigger) return wire;
    const when = fired?.get(order.id);
    const triggered = when ? { at: when.at, by: when.by, referencePrice: when.referencePrice } : null;
    return { ...wire, type: markets?.has(order.id) ? 'stop' : 'stop_limit', stopPrice: trigger, triggered };
  };
}

export type OcoExitLegs = { readonly takeProfit: string; readonly stopLoss: string; readonly stopLossLimit: string | null };

async function withOcoExit(deps: PrivateRestDeps, orders: readonly OrderRecord[]) {
  const ids = orders.map((o) => o.id);
  const [legs, links] = await Promise.all([
    deps.ocoExits && orders.length > 0 ? deps.ocoExits(ids) : null,
    deps.orderLinks && orders.length > 0 ? deps.orderLinks(ids) : null,
  ]);
  return <W extends object>(order: OrderRecord, wire: W): W => {
    const found = legs?.get(order.id);
    const link = links?.get(order.id);
    const linked = link ? { ...wire, linked: link } : wire;
    if (!found) return linked;
    const kind = /^bracket:.+:exit$/.test(order.clientOrderId ?? '') ? 'bracket_exit' : 'oco';
    return { ...linked, exit: { kind, ...found } };
  };
}

async function withHold(deps: PrivateRestDeps, orders: readonly OrderRecord[], log: { warn: (obj: object, msg: string) => void }) {
  const holds =
    deps.orderHolds && orders.length > 0
      ? await deps.orderHolds(orders).catch((err: unknown) => {
          log.warn({ err, orders: orders.length }, 'order hold read failed; the orders read leaves the hold out');
          return null;
        })
      : null;
  return <W extends object>(order: OrderRecord, wire: W): W => (holds ? { ...wire, hold: holds.get(order.id) ?? null } : wire);
}

const ORDER_FIELDS = new Set(['symbol', 'side', 'type', 'amount', 'price', 'timeInForce', 'postOnly', 'clientOrderId']);

/** A field this door can't carry out refuses by name: an order that quietly drops a stop is not the order that was sent. */
export function mapCreateOrderBody(order: CreateOrderRequest, raw: unknown = order): PlaceOrderInput {
  const extra = Object.entries(raw as object).filter(([key, value]) => !ORDER_FIELDS.has(key) && value !== false);
  if (extra.length > 0 || (order.type !== 'market' && order.type !== 'limit')) {
    const what = extra.length > 0 ? extra.map(([key]) => key).join(', ') : `type ${order.type}`;
    throw new TradeError(`an order here takes no ${what}`, 'trade.order_type_unsupported');
  }
  if (order.timeInForce === 'MOC') {
    throw new TradeError('maker-or-cancel is not yet accepted by the trade service', 'trade.invalid_tif');
  }
  return {
    symbol: order.symbol,
    side: order.side,
    type: order.type,
    qty: parseAmount(order.amount),
    price: order.price === undefined ? null : parseAmount(order.price),
    tif: order.postOnly === true ? 'PO' : (order.timeInForce ?? 'GTC'),
    clientOrderId: order.clientOrderId,
  };
}

export function presentCcxtOrder(order: OrderRecord, symbol: string, opts?: { fills?: readonly Pick<FillRecord, 'quoteAmount'>[] }) {
  const ts = order.createdAt.getTime();
  const amount = formatAmount(order.qty);
  const filled = formatAmount(order.filledQty);
  const remaining = formatAmount(order.qty - order.filledQty);
  const price = order.price === null ? null : formatAmount(order.price);
  const cost = presentCcxtOrderCost(order, opts?.fills);

  return {
    id: order.id,
    clientOrderId:
      order.replacementOf !== null && order.clientOrderId?.startsWith('replace:')
        ? order.clientOrderId.slice('replace:'.length)
        : order.clientOrderId,
    timestamp: ts,
    datetime: new Date(ts).toISOString(),
    lastTradeTimestamp: null as number | null,
    symbol,
    type: order.type,
    side: order.side,
    timeInForce: order.tif,
    postOnly: order.tif === 'PO',
    reduceOnly: false,
    price,
    stopPrice: null as string | null,
    average: null as string | null,
    amount,
    filled,
    remaining,
    cost,
    status: toCcxtOrderStatus(order.status),
    rejectCode: order.rejectCode,
    tag: order.tag ?? null,
    feeDiscount: Number.isInteger(order.feeDiscountBps) && order.feeDiscountBps >= 0 ? bpsToFeeRate(order.feeDiscountBps) : undefined,
    recoveryReason: order.recoveryReason,
    reconciliationKey: order.reconciliationKey,
    executionOutcome:
      order.recoveryReason && order.reconciliationKey
        ? {
            outcome: 'OUTCOME_UNKNOWN' as const,
            state: order.recoveryReason === 'SUBMIT_UNKNOWN' ? ('SUBMIT_UNKNOWN' as const) : ('RECONCILING' as const),
            reasonCode: order.recoveryReason,
            reconciliationKey: order.reconciliationKey,
          }
        : null,
    recoveryRequired: order.status === 'recovery_required' || order.status === 'hold_unknown',
    holdUnknown: order.status === 'hold_unknown',
    lifecycleState: order.status === 'recovery_required' ? ('RECOVERY_REQUIRED' as const) : null,
    fee: null as { cost: string; currency: string } | null,
    trades: [] as [],
  };
}

function bpsToFeeRate(bps: number): string {
  if (!Number.isInteger(bps) || bps < 0) return '0';
  const whole = Math.floor(bps / 10_000);
  const frac = bps % 10_000;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(4, '0')}`.replace(/0+$/, '');
}

export function presentCcxtTradingFee(market: Market) {
  return {
    symbol: market.symbol,
    maker: bpsToFeeRate(market.makerBps),
    taker: bpsToFeeRate(market.takerBps),
    percentage: true as const,
  };
}

function feeProductOf(market: Market): 'spot' | 'perpetual' | null {
  return market.kind === 'spot' ? 'spot' : market.kind === 'futures' ? 'perpetual' : null;
}

function tieredMarket(market: Market): boolean {
  return market.kind === 'spot' && !market.paper;
}

export interface AccountFeeTerms {
  readonly tierId: string;
  readonly discountBps: number;
}

const REGULAR_TERMS: AccountFeeTerms = { tierId: REGULAR_FEE_TIER, discountBps: 0 };

export function presentAccountFees(
  markets: readonly Market[],
  schedule: Extract<OwnerFeeSchedule, { published: true }>,
  terms: AccountFeeTerms = REGULAR_TERMS,
): Record<
  string,
  ReturnType<typeof presentCcxtTradingFee> & { makerBps: number; takerBps: number; version: string; tier: string; discountBps: number }
> {
  const out: ReturnType<typeof presentAccountFees> = {};
  for (const market of markets) {
    const product = feeProductOf(market);
    if (!product) continue;
    const tierId = tieredMarket(market) ? terms.tierId : REGULAR_FEE_TIER;
    let rates: { makerBps: number; takerBps: number } | null;
    try {
      rates = publishedProductBps(schedule, product, product === 'spot' ? { symbol: market.symbol, tierId } : undefined);
      if (rates) {
        rates = {
          makerBps: discountedFeeBps(rates.makerBps, terms.discountBps),
          takerBps: discountedFeeBps(rates.takerBps, terms.discountBps),
        };
      }
    } catch (err) {
      if (err instanceof FeeScheduleError) continue;
      throw err;
    }
    if (!rates) continue;
    out[market.symbol] = {
      symbol: market.symbol,
      maker: bpsToFeeRate(rates.makerBps),
      taker: bpsToFeeRate(rates.takerBps),
      percentage: true,
      makerBps: rates.makerBps,
      takerBps: rates.takerBps,
      version: schedule.version,
      tier: tierId,
      discountBps: terms.discountBps,
    };
  }
  return out;
}

const ADMIN_FEE_SOURCE = 'TRADE_FEE_SCHEDULE' as const;

export type AdminFeeRefusal =
  'trade.fee_product_unpublished' | 'trade.fee_schedule_blank' | 'trade.rebate_recipe_unavailable' | 'trade.min_fee_recipe_unavailable';

export interface AdminMarketFee {
  readonly symbol: string;
  readonly kind: Market['kind'];
  readonly product: 'spot' | 'perpetual' | null;
  readonly charged: {
    readonly makerBps: string;
    readonly takerBps: string;
    readonly makerRate: string;
    readonly takerRate: string;
  } | null;
  readonly refusal: AdminFeeRefusal | null;
}

export function presentAdminFees(markets: readonly Market[], schedule: Extract<OwnerFeeSchedule, { published: true }>) {
  const rows: AdminMarketFee[] = markets.map((market) => {
    const product = feeProductOf(market);
    let rates: { makerBps: number; takerBps: number } | null = null;
    let refusal: AdminFeeRefusal | null = null;
    if (product) {
      try {
        rates = publishedProductBps(schedule, product, product === 'spot' ? { symbol: market.symbol } : undefined);
      } catch (err) {
        if (!(err instanceof FeeScheduleError)) throw err;
        refusal = err.code === 'trade.fee_schedule_invalid' ? 'trade.fee_schedule_blank' : err.code;
      }
    }
    return {
      symbol: market.symbol,
      kind: market.kind,
      product,
      charged: rates
        ? {
            makerBps: String(rates.makerBps),
            takerBps: String(rates.takerBps),
            makerRate: bpsToFeeRate(rates.makerBps),
            takerRate: bpsToFeeRate(rates.takerBps),
          }
        : null,
      refusal: rates ? null : (refusal ?? 'trade.fee_product_unpublished'),
    };
  });
  return { source: ADMIN_FEE_SOURCE, version: schedule.version, markets: rows };
}

export function presentCcxtMyTrade(fill: FillRecord, symbol: string) {
  const ts = fill.ts.getTime();
  return {
    id: fill.id,
    order: fill.orderId,
    timestamp: ts,
    datetime: new Date(ts).toISOString(),
    symbol,
    type: null as string | null,
    side: fill.side,
    takerOrMaker: fill.liquidity,
    price: formatAmount(fill.price),
    amount: formatAmount(fill.qty),
    cost: formatAmount(fill.quoteAmount),
    fee: {
      cost: formatAmount(fill.feeAmount),
      currency: fill.feeAsset,
      rate: bpsToFeeRate(fill.feeBps),
    },
    ...(fill.rebate
      ? { rebate: { cost: formatAmount(fill.rebate.amount), currency: fill.rebate.asset, rate: bpsToFeeRate(fill.rebate.bps) } }
      : {}),
    ...(fill.feeFallback ? { feeFallback: fill.feeFallback } : {}),
  };
}

function parsePrivateRestLimit(raw: unknown, max: number): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed === '' || !/^\d+$/.test(trimmed)) return undefined;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > max) return undefined;
  return n;
}

const MAX_DATE_MS = 8_640_000_000_000_000;

function parseSince(raw: unknown): { ok: true; sinceMs?: number } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, sinceMs: undefined };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > MAX_DATE_MS) {
    return { ok: false, message: 'since must be a non-negative unix timestamp in milliseconds' };
  }
  return { ok: true, sinceMs: Math.floor(n) };
}

type ClosedQuery = {
  symbol?: string;
  limit?: string;
  since?: string;
  until?: string;
  side?: string;
  status?: string;
  before?: string;
};

const CLOSED_STATUS_WORDS: Record<string, 'filled' | 'cancelled' | 'rejected' | 'expired'> = {
  closed: 'filled',
  canceled: 'cancelled',
  rejected: 'rejected',
  expired: 'expired',
};

export type ClosedOrderType = 'market' | 'limit' | 'stop_limit' | 'stop';
const CLOSED_ORDER_TYPES: readonly string[] = ['market', 'limit', 'stop_limit', 'stop'];

function parseClosedFilters(query: {
  side?: unknown;
  status?: unknown;
  type?: unknown;
}):
  | { ok: true; side?: 'buy' | 'sell'; status?: 'filled' | 'cancelled' | 'rejected' | 'expired'; type?: ClosedOrderType }
  | { ok: false; message: string } {
  const out: { side?: 'buy' | 'sell'; status?: 'filled' | 'cancelled' | 'rejected' | 'expired'; type?: ClosedOrderType } = {};
  if (query.type !== undefined && query.type !== '') {
    if (typeof query.type !== 'string' || !CLOSED_ORDER_TYPES.includes(query.type)) {
      return { ok: false, message: 'type must be market, limit, stop_limit or stop' };
    }
    out.type = query.type as ClosedOrderType;
  }
  if (query.side !== undefined && query.side !== '') {
    if (query.side !== 'buy' && query.side !== 'sell') return { ok: false, message: 'side must be buy or sell' };
    out.side = query.side;
  }
  if (query.status !== undefined && query.status !== '') {
    const mapped =
      typeof query.status === 'string' && Object.hasOwn(CLOSED_STATUS_WORDS, query.status) ? CLOSED_STATUS_WORDS[query.status] : undefined;
    if (!mapped) return { ok: false, message: 'status must be closed, canceled, rejected or expired' };
    out.status = mapped;
  }
  return { ok: true, ...out };
}

async function symbolForOrder(
  order: OrderRecord,
  cache: Map<string, string>,
  marketById: (id: string) => Promise<Market | null>,
): Promise<string> {
  let symbol = cache.get(order.marketId);
  if (symbol === undefined) {
    const market = await marketById(order.marketId);
    symbol = market?.symbol ?? order.marketId;
    cache.set(order.marketId, symbol);
  }
  return symbol;
}

function sendCcxt(reply: FastifyReply, res: CcxtErrorResponse): FastifyReply {
  return reply.code(res.status).send(res.body);
}

function stampServerTime(reply: FastifyReply, deps: PrivateRestDeps): number {
  const serverTime = (deps.now ?? (() => new Date()))().getTime();
  reply.header('x-server-time', String(serverTime));
  return serverTime;
}

function sendDomainError(reply: FastifyReply, err: unknown): FastifyReply | null {
  if (err instanceof OpenOrdersLimitUnsetError) {
    return sendCcxt(reply, badRequest(err.message, err.code));
  }
  const mapped = toCcxtError(err);
  if (!mapped) return null;
  return sendCcxt(reply, mapped);
}

export function registerPrivateRest(app: FastifyInstance, deps: PrivateRestDeps): void {
  const edgeContext = createEdgeContext({ secret: deps.edgeSecret, ...deps.edgeTrust, serviceName: deps.serviceName });

  function contextFrom(req: FastifyRequest): Context {
    const edgeReq: EdgeRequest = {
      headers: req.headers as Record<string, string | string[] | undefined>,
      id: req.id,
    };
    return edgeContext(edgeReq);
  }

  function requirePrincipal(req: FastifyRequest, reply: FastifyReply): Principal | null {
    const ctx = contextFrom(req);
    const principal = ctx.principal;
    if (!principal) {
      void sendCcxt(reply, UNAUTHENTICATED);
      return null;
    }
    return principal;
  }

  attachCopyExportRoute(app, deps.copyExport, requirePrincipal);
  attachAlgoRestRoutes(app, {
    requirePrincipal,
    requireTradeJurisdiction,
    venueAlgo: deps.venueAlgo ?? null,
    regionOf: (req) => contextFrom(req).region,
  });
  attachStatementRoutes(app, deps.statements, requirePrincipal);
  attachApiKeyRotationRoutes(app, deps.apiKeyRotation, requirePrincipal);

  function tradeAccessDecision(req: FastifyRequest, principal: Principal, kycTier = principal.tier) {
    const { region } = contextFrom(req);
    return checkAccess({ module: 'trade', plane: 'fiat', region, kycTier });
  }

  function requireTradeJurisdiction(req: FastifyRequest, reply: FastifyReply, principal: Principal, kycTier = principal.tier): boolean {
    const decision = tradeAccessDecision(req, principal, kycTier);
    if (!decision.allowed) {
      void reply.code(403).send({
        ...permissionDenied(decision.reason, decision.code).body,
        ...(decision.requiredTier ? { requiredTier: decision.requiredTier } : {}),
      });
      return false;
    }
    return true;
  }

  function requireVenueJurisdiction(req: FastifyRequest, reply: FastifyReply, principal: Principal): boolean {
    return requireTradeJurisdiction(req, reply, principal, tradeTier(principal));
  }

  attachRecurringRestRoutes(app, deps.recurring ?? null, {
    requirePrincipal,
    requireTradeJurisdiction: requireVenueJurisdiction,
    regionOf: (req) => contextFrom(req).region,
  });
  const agentOrders = deps.agentOrders ?? null;
  attachUserVenueRoutes(app, deps.userVenue ?? null, {
    requirePrincipal,
    requireTradeJurisdiction: requireVenueJurisdiction,
    tradeAccessBlocker: (req, principal) => {
      const decision = tradeAccessDecision(req, principal, tradeTier(principal));
      return decision.allowed ? null : { code: decision.code, message: decision.reason };
    },
    slippageCapBps: deps.userVenueSlippageCapBps ?? null,
    spreadLimitBps: deps.userVenueSpreadLimitBps ?? null,
    sellQuotes: deps.venueSellQuotes ?? null,
    converts: deps.venueConverts ?? null,
    venueStatements: deps.venueStatements ?? null,
    deskUsers: deps.venueDeskUsers ?? null,
    marginSamples: deps.venueMarginSamples ?? null,
    venueAdlAcks: deps.venueAdlAcks ?? null,
    builderFeesOf: deps.venueBuilderFees ?? null,
    coverParts: (req, principal) => deps.venueProtections?.coverParts(principal, contextFrom(req).region) ?? null,
  });
  attachAgentAccountRoutes(
    app,
    deps.agentAccounts ?? null,
    { requirePrincipal, requireTradeJurisdiction },
    agentOrders,
    deps.agentActivity ?? null,
  );
  attachOwnAgentTradingRoutes(
    app,
    deps.ownAgentTrading ?? null,
    { requirePrincipal, requireTradeJurisdiction },
    deps.ownAgentRebalance ?? null,
  );
  attachLiveRunRoutes(app, deps.liveRuns ?? null, {
    requirePrincipal,
    requireTradeJurisdiction,
    regionOf: (req) => contextFrom(req).region,
  });
  attachProtectionRoutes(app, deps.venueProtections ?? null, {
    requirePrincipal,
    requireTradeJurisdiction: requireVenueJurisdiction,
    regionOf: (req) => contextFrom(req).region,
  });
  attachSpotConditionalRoutes(app, deps.venueSpotConditionals ?? null, {
    requirePrincipal,
    requireTradeJurisdiction: requireVenueJurisdiction,
    regionOf: (req) => contextFrom(req).region,
  });

  app.get<{ Querystring: { limit?: string } }>('/api/v1/admin/orders/open', privateWith('trade:read', 'admin:read'), async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;
    try {
      requireScope(principal, 'admin:read');
      const limit = parsePrivateRestLimit(req.query.limit, MAX_HISTORY);
      if (limit === undefined) {
        return sendCcxt(reply, badRequest('admin orders limit is unset — refuse to invent 100', TRADE_ADMIN_ORDERS_LIMIT_UNSET));
      }
      if (!deps.adminOpenOrders) {
        return reply.code(503).send({ error: 'admin order projection is not configured', code: 'trade.admin_orders_unconfigured' });
      }
      const orders = await deps.adminOpenOrders(principal, limit);
      const symbolByMarket = new Map<string, string>();
      const wire = [];
      for (const order of orders) {
        const symbol = await symbolForOrder(order, symbolByMarket, deps.marketById);
        wire.push({ ...presentCcxtOrder(order, symbol), userId: order.userId, seeded: order.seeded });
      }
      return reply.code(200).send(wire);
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.get('/api/v1/admin/fees', privateWith('trade:read', 'admin:read'), async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;
    try {
      requireScope(principal, 'admin:read');
      const schedule = deps.feeScheduleNow ? await deps.feeScheduleNow() : deps.feeSchedule;
      if (!schedule || schedule.published !== true) {
        return reply.code(503).send({
          code: 'ExchangeNotAvailable',
          message: FEE_SCHEDULE_RESIDUAL,
          intafacedCode: 'trade.fee_schedule_blank',
        });
      }
      return reply.code(200).send(presentAdminFees(await deps.markets(MARKETS_LIMIT_MAX), schedule));
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.get<{ Querystring: { symbol?: string; limit?: string } }>('/api/v1/orders/open', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;

    let marketId: string | undefined;
    const symbolRaw = req.query.symbol;
    if (symbolRaw !== undefined && symbolRaw !== '') {
      const symbol = decodeURIComponent(symbolRaw);
      const market = await deps.marketBySymbol(symbol);
      if (!market) {
        return sendCcxt(reply, badSymbol(symbol));
      }
      marketId = market.id;
    }
    const limit = parsePrivateRestLimit(req.query.limit, MAX_HISTORY);
    if (limit === undefined) {
      return sendCcxt(reply, badRequest('orders/open limit is unset — refuse to invent 100', TRADE_ORDERS_OPEN_LIMIT_UNSET));
    }

    try {
      const orders = await deps.openOrders(principal, marketId, limit);
      const serverTime = stampServerTime(reply, deps);
      const symbolByMarket = new Map<string, string>();
      const wire = [];
      const withStop = await withStopTriggers(deps, orders);
      const withExit = await withOcoExit(deps, orders);
      const withHeld = await withHold(deps, orders, req.log);
      const withPaidOf = await withPaid(deps, principal, orders, req.log);
      for (const order of orders) {
        const symbol = await symbolForOrder(order, symbolByMarket, deps.marketById);
        wire.push({ ...withHeld(order, withExit(order, withStop(order, withPaidOf(order, presentCcxtOrder(order, symbol))))), serverTime });
      }
      return reply.code(200).send(wire);
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.get<{ Querystring: ClosedQuery }>('/api/v1/orders/closed', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;

    let marketId: string | undefined;
    const symbolRaw = req.query.symbol;
    if (symbolRaw !== undefined && symbolRaw !== '') {
      const symbol = decodeURIComponent(symbolRaw);
      const market = await deps.marketBySymbol(symbol);
      if (!market) {
        return sendCcxt(reply, badSymbol(symbol));
      }
      marketId = market.id;
    }
    const limit = parsePrivateRestLimit(req.query.limit, MAX_HISTORY);
    if (limit === undefined) {
      return sendCcxt(reply, badRequest('orders/closed limit is unset — refuse to invent 100', TRADE_ORDERS_CLOSED_LIMIT_UNSET));
    }
    const sinceParsed = parseSince(req.query.since);
    if (!sinceParsed.ok) {
      return sendCcxt(reply, badRequest(sinceParsed.message, 'trade.invalid_since'));
    }
    const untilParsed = parseSince(req.query.until);
    if (!untilParsed.ok) {
      return sendCcxt(reply, badRequest(untilParsed.message.replace('since', 'until'), 'trade.invalid_until'));
    }
    if (sinceParsed.sinceMs !== undefined && untilParsed.sinceMs !== undefined && untilParsed.sinceMs < sinceParsed.sinceMs) {
      return sendCcxt(reply, badRequest('until must not be before since', 'trade.invalid_until'));
    }
    const filters = parseClosedFilters(req.query);
    if (!filters.ok) {
      return sendCcxt(reply, badRequest(filters.message, 'trade.invalid_filter'));
    }
    const before = req.query.before;
    if (before !== undefined && before !== '' && !ORDER_ID_SHAPE.test(before)) {
      return sendCcxt(reply, badRequest('before must be the id of an order on the previous page', 'trade.invalid_cursor'));
    }

    try {
      const orders = await deps.orderHistory(principal, {
        marketId,
        limit,
        sinceMs: sinceParsed.sinceMs,
        ...(untilParsed.sinceMs !== undefined ? { untilMs: untilParsed.sinceMs } : {}),
        ...(filters.side ? { side: filters.side } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.type ? { type: filters.type } : {}),
        ...(before ? { before } : {}),
      });
      const symbolByMarket = new Map<string, string>();
      const wire = [];
      const withStop = await withStopTriggers(deps, orders);
      const withExit = await withOcoExit(deps, orders);
      const withHeld = await withHold(deps, orders, req.log);
      const withPaidOf = await withPaid(deps, principal, orders, req.log);
      for (const order of orders) {
        const symbol = await symbolForOrder(order, symbolByMarket, deps.marketById);
        wire.push(withHeld(order, withExit(order, withStop(order, withPaidOf(order, presentCcxtOrder(order, symbol))))));
      }
      return reply.code(200).send(wire);
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.get<{ Querystring: { symbol?: string; limit?: string; since?: string } }>(
    '/api/v1/account/trades',
    privateRead,
    async (req, reply) => {
      const principal = requirePrincipal(req, reply);
      if (!principal) return;

      const limit = parsePrivateRestLimit(req.query.limit, MAX_FILLS);
      if (limit === undefined) {
        return sendCcxt(reply, badRequest('account/trades limit is unset — refuse to invent 100', TRADE_ACCOUNT_TRADES_LIMIT_UNSET));
      }
      const sinceParsed = parseSince(req.query.since);
      if (!sinceParsed.ok) {
        return sendCcxt(reply, badRequest(sinceParsed.message, 'trade.invalid_since'));
      }
      let filterMarketId: string | undefined;
      const symbolRaw = req.query.symbol;
      if (symbolRaw !== undefined && symbolRaw !== '') {
        const symbol = decodeURIComponent(symbolRaw);
        const market = await deps.marketBySymbol(symbol);
        if (!market) {
          return sendCcxt(reply, badSymbol(symbol));
        }
        filterMarketId = market.id;
      }

      try {
        const fills = await deps.myFills(principal, limit, filterMarketId, sinceParsed.sinceMs);
        const serverTime = stampServerTime(reply, deps);
        const symbolByMarket = new Map<string, string>();
        const wire = [];
        for (const fill of fills) {
          let symbol = symbolByMarket.get(fill.marketId);
          if (symbol === undefined) {
            const market = await deps.marketById(fill.marketId);
            symbol = market?.symbol ?? fill.marketId;
            symbolByMarket.set(fill.marketId, symbol);
          }
          wire.push({ ...presentCcxtMyTrade(fill, symbol), serverTime });
        }
        return reply.code(200).send(wire);
      } catch (err) {
        const sent = sendDomainError(reply, err);
        if (sent) return sent;
        throw err;
      }
    },
  );

  app.get('/api/v1/account/fees', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;

    try {
      requireScope(principal, 'trade:read');
      const listed = await deps.markets(MARKETS_LIMIT_MAX);
      if (listed.length === 0) return reply.code(200).send({});
      const schedule = deps.feeScheduleNow ? await deps.feeScheduleNow() : deps.feeSchedule;
      if (!schedule || schedule.published !== true) {
        return reply.code(503).send({
          code: 'ExchangeNotAvailable',
          message: 'published fee schedule is unavailable',
          intafacedCode: 'trade.fee_schedule_blank',
        });
      }
      const refuse = (message: string, intafacedCode: string) =>
        reply.code(503).send({ code: 'ExchangeNotAvailable', message, intafacedCode });
      const [tier, discount] = await Promise.allSettled([
        deps.feeTier && listed.some(tieredMarket) ? deps.feeTier(principal.userId, schedule) : Promise.resolve(REGULAR_FEE_TIER),
        deps.feeDiscountBps ? deps.feeDiscountBps(principal.userId) : Promise.resolve(0),
      ]);
      if (tier.status === 'rejected') {
        req.log.warn({ err: tier.reason }, 'fee tier read failed; the fee read refuses');
        return refuse('fee tier is unavailable', 'trade.fee_tier_unavailable');
      }
      if (discount.status === 'rejected' || !Number.isInteger(discount.value) || discount.value < 0 || discount.value >= 10_000) {
        req.log.warn(
          { err: discount.status === 'rejected' ? discount.reason : discount.value },
          'rank discount read failed; the fee read refuses',
        );
        return refuse('rank discount is unavailable', 'trade.perks_unavailable');
      }
      const tierId = tier.value;
      const discountBps = discount.value;
      return reply.code(200).send(presentAccountFees(listed, schedule, { tierId, discountBps }));
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.get('/api/v1/fees/published', publicRead, async (_req, reply) => {
    try {
      const schedule = deps.feeScheduleNow ? await deps.feeScheduleNow() : deps.feeSchedule;
      if (!schedule || schedule.published !== true) {
        return reply.code(503).send({
          code: 'ExchangeNotAvailable',
          message: 'published fee schedule is unavailable',
          intafacedCode: 'trade.fee_schedule_blank',
        });
      }
      const listed = await deps.markets(MARKETS_LIMIT_MAX);
      const fees: Record<string, { makerBps: number; takerBps: number }> = {};
      for (const [symbol, row] of Object.entries(presentAccountFees(listed, schedule))) {
        fees[symbol] = { makerBps: row.makerBps, takerBps: row.takerBps };
      }
      const spotSymbols = listed.filter((market) => market.kind === 'spot').map((market) => market.symbol);
      const feeToken = schedule.ifcFee ? { asset: schedule.ifcFee.tokenAsset, perUnit: schedule.ifcFee.perUnit } : null;
      return reply
        .code(200)
        .send({ version: schedule.version, fees, ...publicFeeSchedule(schedule, spotSymbols), feeToken, ownBook: false });
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.get<{ Params: { symbol: string } }>('/api/v1/account/market-lifecycle/:symbol', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;
    try {
      requireScope(principal, 'trade:read');
      const symbol = decodeURIComponent(req.params.symbol);
      const market = await deps.marketBySymbol(symbol);
      if (!market) return sendCcxt(reply, badSymbol(symbol));
      if (!deps.lifecycleForMarket) {
        return reply.code(503).send({
          error: 'market lifecycle authority is not configured',
          code: 'trade.lifecycle_authority_unavailable',
          state: 'REFUSED',
          recovery: { required: true, evidenceRefs: [] },
        });
      }
      const snapshot = await deps.lifecycleForMarket(market);
      if (!snapshot) {
        return reply.code(503).send({
          error: 'market lifecycle authority returned no evidence',
          code: 'trade.lifecycle_authority_unavailable',
          state: 'REFUSED',
          recovery: { required: true, evidenceRefs: [] },
        });
      }
      return reply.code(200).send(snapshot);
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.get('/api/v1/account/balance', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;

    try {
      requireScope(principal, 'trade:read');
      const keySubAccount = principal.kid ? principal.sub_account : undefined;
      if (keySubAccount && !deps.subAccountBalances) {
        return sendCcxt(reply, {
          status: 403,
          body: { code: 'PermissionDenied', message: 'Sub-account balances are not served here', intafacedCode: 'ownership.denied' },
        });
      }
      const rows =
        keySubAccount && deps.subAccountBalances ? await deps.subAccountBalances(keySubAccount) : await deps.userBalances(principal.userId);
      const serverTime = stampServerTime(reply, deps);
      return reply.code(200).send({ ...presentCcxtBalances(rows, new Date(serverTime)), serverTime });
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.get('/api/v1/positions', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;
    try {
      requireScope(principal, 'trade:read');
      if (await deps.hasOpenOwnPositions(principal)) {
        return reply.code(503).send({
          code: 'ExchangeNotAvailable',
          message: 'positions on our own futures are not served here',
          intafacedCode: 'trade.futures_disabled',
        });
      }
      return reply.code(200).send([]);
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.post('/api/v1/orders', privateWrite, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;
    if (!requireTradeJurisdiction(req, reply, principal)) return;
    const parsed = createOrderRequestSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(createBodyRefusal(parsed.error, 'invalid create order body'));
    try {
      const order = await deps.placeOrder(principal, mapCreateOrderBody(parsed.data, req.body));
      const market = await deps.marketById(order.marketId);
      const withPaidOf = await withPaid(deps, principal, [order], req.log);
      return reply.code(201).send(withPaidOf(order, presentCcxtOrder(order, market?.symbol ?? parsed.data.symbol)));
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  async function presentOrder(principal: Principal, order: OrderRecord, log: { warn: (obj: object, msg: string) => void }) {
    const market = await deps.marketById(order.marketId);
    const withStop = await withStopTriggers(deps, [order]);
    const withExit = await withOcoExit(deps, [order]);
    const withHeld = await withHold(deps, [order], log);
    const withPaidOf = await withPaid(deps, principal, [order], log);
    const wire = withPaidOf(order, presentCcxtOrder(order, market?.symbol ?? order.marketId));
    return withHeld(order, withExit(order, withStop(order, wire)));
  }

  async function orderByClientId(
    principal: Principal,
    req: { params: { clientOrderId: string }; query: { symbol?: string } },
    reply: FastifyReply,
  ): Promise<OrderRecord | null> {
    const symbolRaw = req.query.symbol;
    if (symbolRaw === undefined || symbolRaw === '') {
      sendCcxt(reply, badRequest('symbol is required: a clientOrderId is unique per market', 'trade.order_symbol_required'));
      return null;
    }
    const symbol = decodeURIComponent(symbolRaw);
    const market = await deps.marketBySymbol(symbol);
    if (!market) {
      sendCcxt(reply, badSymbol(symbol));
      return null;
    }
    const order = deps.findClientOrder
      ? await deps.findClientOrder(principal, { marketId: market.id, symbol, clientOrderId: req.params.clientOrderId })
      : null;
    if (!order) throw new TradeError('order not found', 'trade.order_not_found');
    return order;
  }

  for (const path of ['/api/v1/orders/by-client-id/:clientOrderId', '/api/v1/orders/by-client/:clientOrderId']) {
    app.get<{ Params: { clientOrderId: string }; Querystring: { symbol?: string } }>(path, privateRead, async (req, reply) => {
      const principal = requirePrincipal(req, reply);
      if (!principal) return;
      try {
        requireScope(principal, 'trade:read');
        const found = await orderByClientId(principal, req, reply);
        if (!found) return reply;
        const order = await deps.getOrder(principal, found.id);
        return reply.code(200).send(await presentOrder(principal, order, req.log));
      } catch (err) {
        const sent = sendDomainError(reply, err);
        if (sent) return sent;
        throw err;
      }
    });

    app.delete<{ Params: { clientOrderId: string }; Querystring: { symbol?: string } }>(path, privateWrite, async (req, reply) => {
      const principal = requirePrincipal(req, reply);
      if (!principal) return;
      if (!requireTradeJurisdiction(req, reply, principal)) return;
      try {
        requireScope(principal, 'trade:write');
        const found = await orderByClientId(principal, req, reply);
        if (!found) return reply;
        const order = await deps.cancelOrder(principal, found.id);
        return reply.code(200).send(await presentOrder(principal, order, req.log));
      } catch (err) {
        const sent = sendDomainError(reply, err);
        if (sent) return sent;
        throw err;
      }
    });
  }

  app.delete<{ Params: { id: string } }>('/api/v1/orders/:id', privateWrite, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;
    if (!requireTradeJurisdiction(req, reply, principal)) return;
    try {
      if (!ORDER_ID_SHAPE.test(req.params.id)) throw new TradeError('order not found', 'trade.order_not_found');
      const order = await deps.cancelOrder(principal, req.params.id);
      return reply.code(200).send(await presentOrder(principal, order, req.log));
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.get<{ Params: { id: string } }>('/api/v1/orders/:id', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;

    try {
      if (!ORDER_ID_SHAPE.test(req.params.id)) throw new TradeError('order not found', 'trade.order_not_found');
      const order = await deps.getOrder(principal, req.params.id);
      return reply.code(200).send(await presentOrder(principal, order, req.log));
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>('/api/v1/orders/:id/trades', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;
    if (!deps.orderFills) {
      return reply.code(503).send({ error: 'order fills are not configured', code: 'trade.order_fills_unconfigured' });
    }
    const limit = parsePrivateRestLimit(req.query.limit, MAX_FILLS);
    if (limit === undefined) {
      return sendCcxt(reply, badRequest('orders/:id/trades limit is unset — refuse to invent 100', TRADE_ACCOUNT_TRADES_LIMIT_UNSET));
    }
    try {
      if (!ORDER_ID_SHAPE.test(req.params.id)) throw new TradeError('order not found', 'trade.order_not_found');
      const fills = await deps.orderFills(principal, req.params.id, limit);
      const serverTime = stampServerTime(reply, deps);
      const symbolByMarket = new Map<string, string>();
      const wire = [];
      for (const fill of fills) {
        let symbol = symbolByMarket.get(fill.marketId);
        if (symbol === undefined) {
          const market = await deps.marketById(fill.marketId);
          symbol = market?.symbol ?? fill.marketId;
          symbolByMarket.set(fill.marketId, symbol);
        }
        wire.push({ ...presentCcxtMyTrade(fill, symbol), serverTime });
      }
      return reply.code(200).send(wire);
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });

  app.get<{ Params: { id: string } }>('/api/v1/orders/:id/amendments', privateRead, async (req, reply) => {
    const principal = requirePrincipal(req, reply);
    if (!principal) return;
    if (!deps.orderAmendments) {
      return reply.code(503).send({ error: 'order amendments are not configured', code: 'trade.amendments_unconfigured' });
    }
    try {
      if (!ORDER_ID_SHAPE.test(req.params.id)) throw new TradeError('order not found', 'trade.order_not_found');
      const amendments = await deps.orderAmendments(principal, req.params.id);
      return reply.code(200).send({ orderId: req.params.id, amendments });
    } catch (err) {
      const sent = sendDomainError(reply, err);
      if (sent) return sent;
      throw err;
    }
  });
}

export function fakeOrder(partial: {
  id?: string;
  userId?: string;
  marketId?: string;
  clientOrderId?: string | null;
  side?: OrderRecord['side'];
  type?: OrderRecord['type'];
  price?: OrderRecord['price'];
  qty?: OrderRecord['qty'];
  filledQty?: OrderRecord['filledQty'];
  status?: OrderRecord['status'];
  tif?: OrderRecord['tif'];
  protectionPrice?: OrderRecord['protectionPrice'];
  rejectCode?: OrderRecord['rejectCode'];
  recoveryReason?: OrderRecord['recoveryReason'];
  reconciliationKey?: OrderRecord['reconciliationKey'];
  replacementOf?: OrderRecord['replacementOf'];
  replacementRequestHash?: OrderRecord['replacementRequestHash'];
  sessionId?: OrderRecord['sessionId'];
  apiKeyId?: OrderRecord['apiKeyId'];
  createdAt?: Date;
}): OrderRecord {
  const qty = partial.qty ?? 1_000_000_000_000_000_000n;
  return {
    id: partial.id ?? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    userId: partial.userId ?? '11111111-1111-4111-8111-111111111111',
    subAccountId: null,
    marketId: partial.marketId ?? '00000000-0000-4000-8000-000000000001',
    clientOrderId: partial.clientOrderId === undefined ? 'cli-1' : partial.clientOrderId,
    side: partial.side ?? 'buy',
    type: partial.type ?? 'limit',
    price: partial.price === undefined ? 100_000_000_000_000_000_000n : partial.price,
    qty,
    filledQty: partial.filledQty ?? 0n,
    status: partial.status ?? 'open',
    tif: partial.tif ?? 'GTC',
    holdAsset: 'USDT',
    holdAmount: 100_000_000_000_000_000_000n,
    amendReleased: 0n,
    feeDiscountBps: 0,
    feeTier: 'regular',
    tag: null,
    protectionPrice: partial.protectionPrice === undefined ? null : partial.protectionPrice,
    engineSequence: 1,
    engineVersion: 1,
    seeded: false,
    rejectCode: partial.rejectCode ?? null,
    recoveryReason: partial.recoveryReason ?? null,
    reconciliationKey: partial.reconciliationKey ?? null,
    replacementOf: partial.replacementOf ?? null,
    replacementRequestHash: partial.replacementRequestHash ?? null,
    sessionId: partial.sessionId ?? '99999999-9999-4999-8999-999999999999',
    apiKeyId: partial.apiKeyId ?? null,
    createdAt: partial.createdAt ?? new Date('2023-11-14T22:13:20.000Z'),
  };
}

export function fakeFill(partial: {
  id?: string;
  orderId?: string;
  marketId?: string;
  userId?: string;
  side?: FillRecord['side'];
  liquidity?: FillRecord['liquidity'];
  price?: FillRecord['price'];
  qty?: FillRecord['qty'];
  quoteAmount?: FillRecord['quoteAmount'];
  feeAsset?: string;
  feeAmount?: FillRecord['feeAmount'];
  feeBps?: number;
  ts?: Date;
}): FillRecord {
  return {
    id: partial.id ?? 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    orderId: partial.orderId ?? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    counterOrderId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    marketId: partial.marketId ?? '00000000-0000-4000-8000-000000000001',
    userId: partial.userId ?? '11111111-1111-4111-8111-111111111111',
    side: partial.side ?? 'buy',
    liquidity: partial.liquidity ?? 'taker',
    price: partial.price ?? 100_000_000_000_000_000_000n,
    qty: partial.qty ?? 1_000_000_000_000_000_000n,
    quoteAmount: partial.quoteAmount ?? 100_000_000_000_000_000_000n,
    feeAsset: partial.feeAsset ?? 'USDT',
    feeAmount: partial.feeAmount ?? 100_000_000_000_000_000n,
    feeBps: partial.feeBps ?? 10,
    sequence: 1,
    ts: partial.ts ?? new Date('2023-11-14T22:13:20.000Z'),
    sessionId: '99999999-9999-4999-8999-999999999999',
    apiKeyId: null,
  };
}
