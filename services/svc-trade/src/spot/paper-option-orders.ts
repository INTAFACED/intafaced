import { requireScope, type Principal } from '@intafaced/auth';
import { isScheduleOpen, nextScheduleTransition, TRADING_SCHEDULES } from '@intafaced/contracts/instruments';
import type { TradingSchedule } from '@intafaced/contracts';
import type { Queryable } from '@intafaced/db';
import type { EventBus } from '@intafaced/events';
import { createMarketLifecycleAdmissionProof, type MarketLifecycleAdmissionProof } from '@intafaced/exchange-contract';
import { formatAmount, mul, type Amount } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { isPaperOption, type MarketLifecyclePort } from '../market-lifecycle.js';
import { FeeScheduleError, publishedProductBps, type OwnerFeeSchedule } from './fee-schedule.js';
import { orderIdFor } from './ids.js';
import { CLOSE_EVENT, spotOrderMove, startSpotOrder } from './order-status.js';
import type { PaperOptionsBook } from './paper-options.js';
import { TradeError, type Market, type OrderRecord, type OrderSide, type TimeInForce, type TradeErrorCode } from './types.js';

export interface PlaceOrderInput {
  readonly marketId?: string;
  readonly symbol?: string;
  readonly side: OrderSide;
  readonly type: string;
  readonly qty: Amount;
  readonly price?: Amount | null;
  readonly tif?: TimeInForce;
  readonly clientOrderId?: string;
}

export type PaperOptionField = 'symbol' | 'type' | 'timeInForce' | 'amount' | 'price' | 'fee';

export interface PaperOptionOrderPorts {
  readonly sql: Sql;
  readonly book: PaperOptionsBook;
  readonly bus: EventBus | undefined;
  readonly marketLifecycle: MarketLifecyclePort | undefined;
  readonly ordersEnabled: boolean;
  now(): Date;
  feeSchedule(): Promise<OwnerFeeSchedule>;
  marketById(marketId: string): Promise<Market | null>;
  marketBySymbol(symbol: string): Promise<Market | null>;
  findOrder(orderId: string): Promise<OrderRecord | null>;
}

const TIFS: readonly TimeInForce[] = ['GTC', 'IOC', 'FOK', 'PO'];

const LIFECYCLE_CODES = new Set<string>([
  'trade.market_halted',
  'trade.market_suspended',
  'trade.lifecycle_authority_unavailable',
  'trade.lifecycle_dossier_required',
  'trade.lifecycle_dossier_invalid',
  'trade.lifecycle_readiness_socket',
  'trade.lifecycle_transition_partial',
  'trade.lifecycle_transition_unknown',
  'trade.lifecycle_recovery_required',
  'trade.product_disabled',
  'trade.matching_market_missing',
  'trade.matching_unavailable',
  'trade.lifecycle_wrong_market',
  'trade.market_status_unknown',
  'trade.lifecycle_authority_stale',
  'trade.market_closed',
  'trade.unknown_schedule',
  'trade.mode_cancel_only',
  'trade.mode_post_only',
] satisfies readonly TradeErrorCode[]);

function assertOpen(market: Market, at: Date): void {
  if (market.status !== 'active') {
    throw new TradeError(`${market.symbol} is ${market.status}, not accepting orders`, 'trade.market_not_tradable');
  }
  const schedule = (TRADING_SCHEDULES as Readonly<Record<string, TradingSchedule | undefined>>)[String(market.schedule)];
  if (!schedule) {
    throw new TradeError(`${market.symbol} has an unknown trading schedule (${String(market.schedule)})`, 'trade.unknown_schedule');
  }
  if (isScheduleOpen(schedule, at)) return;
  const next = nextScheduleTransition(schedule, at);
  throw new TradeError(
    next?.open ? `${market.symbol} is closed and reopens at ${next.at.toISOString()}` : `${market.symbol} is closed`,
    'trade.market_closed',
  );
}

function assertSize(market: Market, qty: Amount): void {
  if (qty <= 0n) throw new TradeError('quantity must be strictly positive', 'trade.invalid_qty');
  if (qty % market.lotSize !== 0n) {
    throw new TradeError(`quantity must be a multiple of the ${formatAmount(market.lotSize)} lot size`, 'trade.invalid_qty');
  }
  if (qty < market.minQty) throw new TradeError(`quantity is below the ${formatAmount(market.minQty)} minimum`, 'trade.invalid_qty');
  if (market.maxQty !== null && qty > market.maxQty) {
    throw new TradeError(`quantity is above the ${formatAmount(market.maxQty)} maximum`, 'trade.invalid_qty');
  }
}

function assertPrice(market: Market, price: Amount | null | undefined, qty: Amount): void {
  if (price == null) throw new TradeError('a paper option order rests as a limit and needs a price', 'trade.invalid_price');
  if (price <= 0n) throw new TradeError('price must be strictly positive', 'trade.invalid_price');
  if (price % market.tickSize !== 0n) {
    throw new TradeError(`price must be a multiple of the ${formatAmount(market.tickSize)} tick size`, 'trade.invalid_price');
  }
  const smallest = mul(price, qty, 'floor');
  if (smallest < market.minNotional) {
    throw new TradeError(
      `order value ${formatAmount(smallest)} ${market.quoteAsset} is below the ${formatAmount(market.minNotional)} minimum`,
      'trade.below_min_notional',
    );
  }
  if (market.zone !== 'higher_risk') return;
  if (market.zoneOrderCap == null) {
    throw new TradeError(
      `${market.symbol} is in the higher-risk zone and its order cap is not set: no order is taken`,
      'trade.zone_setting_unset',
    );
  }
  const largest = mul(price, qty, 'ceil');
  if (largest > market.zoneOrderCap) {
    throw new TradeError(
      `order value ${formatAmount(largest)} ${market.quoteAsset} is over the higher-risk zone cap of ${formatAmount(market.zoneOrderCap)} ${market.quoteAsset}`,
      'trade.zone_cap_exceeded',
    );
  }
}

function assertFeesPublished(schedule: OwnerFeeSchedule, symbol: string): void {
  try {
    if (publishedProductBps(schedule, 'spot', { symbol }) !== null) return;
  } catch (err) {
    if (err instanceof FeeScheduleError) throw new TradeError(err.residual, 'trade.fee_schedule_blank');
    throw err;
  }
  throw new TradeError('published fee schedule is unavailable', 'trade.fee_schedule_blank');
}

/** Orders on paper options: practice money in tables of their own. Nothing here reads or posts to the ledger. */
export class PaperOptionOrders {
  constructor(private readonly ports: PaperOptionOrderPorts) {}

  /** Every reason this order can't be placed now. Placing refuses with the first one, so the check and the placing agree. */
  async refusals(market: Market, order: PlaceOrderInput): Promise<Array<{ field: PaperOptionField; error: TradeError }>> {
    return (await this.judge(market, order)).refusals;
  }

  async place(principal: Principal, input: PlaceOrderInput): Promise<OrderRecord> {
    requireScope(principal, 'trade:write');
    const market = input.marketId
      ? await this.ports.marketById(input.marketId)
      : input.symbol
        ? await this.ports.marketBySymbol(input.symbol)
        : null;
    if (!market) throw new TradeError(`market ${input.marketId ?? input.symbol ?? ''} not found`, 'trade.market_not_found');
    if (!isPaperOption(market)) {
      throw new TradeError('we take no orders on a book of our own; place them on your own venue account', 'trade.spot_disabled');
    }
    if (!principal.sid?.trim() && !principal.kid?.trim()) {
      throw new TradeError('a paper order needs the session or the API key it came from', 'trade.auth_attribution_missing');
    }
    const clientOrderId = input.clientOrderId;
    if (clientOrderId == null || clientOrderId.length < 1 || clientOrderId.length > 64) {
      throw new TradeError(
        'clientOrderId is required (1–64 chars) so a retry cannot place a second order',
        'trade.client_order_id_required',
      );
    }
    const orderId = orderIdFor(principal.userId, market.id, clientOrderId);
    const existing = await this.ports.findOrder(orderId);
    if (existing) return this.sameOrder(existing, input);

    const { refusals, proof } = await this.judge(market, input);
    if (refusals[0]) throw refusals[0].error;
    if (!proof || input.price == null) throw new Error(`paper order ${orderId} passed its checks without a price or a proof`);

    const { price } = input;
    let wrote = false;
    await this.ports.book.place({
      orderId,
      userId: principal.userId,
      market,
      side: input.side,
      price,
      qty: input.qty,
      tif: input.tif ?? 'GTC',
      now: () => this.ports.now(),
      insertOrder: async (tx) => (wrote = await this.insert(tx, { orderId, clientOrderId, principal, market, input, price, proof })),
    });
    const placed = await this.ports.findOrder(orderId);
    if (!placed) throw new TradeError(`order ${orderId} vanished during paper place`, 'trade.order_not_found');
    if (!wrote) return this.sameOrder(placed, input);
    await this.publish(placed);
    return placed;
  }

  async cancel(principal: Principal, orderId: string): Promise<OrderRecord> {
    requireScope(principal, 'trade:write');
    const order = await this.ports.findOrder(orderId);
    if (!order || order.userId !== principal.userId) throw new TradeError(`order ${orderId} not found`, 'trade.order_not_found');
    const market = await this.ports.marketById(order.marketId);
    if (!market || !isPaperOption(market)) {
      throw new TradeError(`order ${orderId} is not a paper option order and cannot be cancelled here`, 'trade.spot_disabled');
    }
    const closed = await this.ports.sql<Array<{ id: string }>>`
      UPDATE trade.orders SET status = ${spotOrderMove(CLOSE_EVENT.cancelled, ['open'])}, updated_at = now()
       WHERE id = ${orderId} AND status = 'open'
      RETURNING id::text AS id
    `;
    const settled = await this.ports.findOrder(orderId);
    if (!settled) throw new TradeError(`order ${orderId} not found`, 'trade.order_not_found');
    if (closed.length === 0) {
      throw new TradeError(`order ${orderId} is ${settled.status} and cannot be cancelled`, 'trade.order_not_open');
    }
    await this.publish(settled);
    return settled;
  }

  private async judge(market: Market, order: PlaceOrderInput) {
    const refusals: Array<{ field: PaperOptionField; error: TradeError }> = [];
    const check = async <T>(field: PaperOptionField, run: () => T | Promise<T>): Promise<T | undefined> => {
      try {
        return await run();
      } catch (error) {
        if (!(error instanceof TradeError)) throw error;
        refusals.push({ field, error });
        return undefined;
      }
    };
    const tif = order.tif ?? 'GTC';
    await check('symbol', () => {
      if (!this.ports.ordersEnabled) throw new TradeError('trading is disabled by the operator kill-switch', 'trade.spot_disabled');
    });
    await check('type', () => {
      if (order.type !== 'limit') throw new TradeError('a paper option order is a limit order', 'trade.order_type_unsupported');
    });
    await check('timeInForce', () => {
      if (!TIFS.includes(tif))
        throw new TradeError(`a paper option order takes GTC, IOC, FOK or post-only, not ${tif}`, 'trade.invalid_tif');
    });
    const proof = await check('symbol', () => this.admit(market, tif === 'PO' ? 'PLACE_POST_ONLY' : 'PLACE'));
    await check('symbol', () => assertOpen(market, this.ports.now()));
    await check('amount', () => assertSize(market, order.qty));
    await check('price', () => assertPrice(market, order.price, order.qty));
    await check('fee', async () => assertFeesPublished(await this.ports.feeSchedule(), market.symbol));
    return { refusals, proof };
  }

  private async admit(market: Market, action: 'PLACE' | 'PLACE_POST_ONLY'): Promise<MarketLifecycleAdmissionProof> {
    const authority = this.ports.marketLifecycle;
    if (!authority) throw new TradeError('market lifecycle authority is not configured', 'trade.lifecycle_authority_unavailable');
    const snapshot = await authority.snapshot(market, { now: this.ports.now().toISOString() });
    const decision = authority.admit(snapshot, action);
    if (decision.decision !== 'ELIGIBLE') {
      const reason = decision.reasonCode ?? '';
      throw new TradeError(
        `market ${market.symbol} lifecycle refuses ${action}: ${decision.reasonCode ?? snapshot.state}`,
        LIFECYCLE_CODES.has(reason) ? (reason as TradeErrorCode) : 'trade.lifecycle_authority_unavailable',
      );
    }
    try {
      return createMarketLifecycleAdmissionProof(snapshot, action, decision.checkedAt);
    } catch {
      throw new TradeError(`market ${market.symbol} lifecycle proof does not match ${action}`, 'trade.lifecycle_proof_mismatch');
    }
  }

  private async insert(
    db: Queryable,
    row: {
      readonly orderId: string;
      readonly clientOrderId: string;
      readonly principal: Principal;
      readonly market: Market;
      readonly input: PlaceOrderInput;
      readonly price: Amount;
      readonly proof: MarketLifecycleAdmissionProof;
    },
  ): Promise<boolean> {
    const { orderId, clientOrderId, principal, market, input, price, proof } = row;
    const inserted = await db`
      INSERT INTO trade.orders (
        id, user_id, market_id, client_order_id, side, type, price, qty, status, tif,
        hold_asset, hold_amount, fee_discount_bps, lifecycle_proof, session_id, api_key_id
      ) VALUES (
        ${orderId}, ${principal.userId}, ${market.id}, ${clientOrderId}, ${input.side}, 'limit',
        ${formatAmount(price)}::numeric, ${formatAmount(input.qty)}::numeric, ${startSpotOrder('paper')}, ${input.tif ?? 'GTC'},
        ${input.side === 'buy' ? market.quoteAsset : market.baseAsset}, 0::numeric, 0,
        ${JSON.stringify(proof)}::text::jsonb, ${principal.sid?.trim() || null}, ${principal.kid?.trim() || null}
      )
      ON CONFLICT DO NOTHING
      RETURNING id
    `;
    return inserted.length === 1;
  }

  private sameOrder(order: OrderRecord, input: PlaceOrderInput): OrderRecord {
    const same =
      order.clientOrderId === input.clientOrderId &&
      order.side === input.side &&
      order.type === input.type &&
      order.qty === input.qty &&
      order.price === (input.price ?? null) &&
      order.tif === (input.tif ?? 'GTC');
    if (!same) throw new TradeError('clientOrderId was already used for a different order request', 'trade.client_order_id_conflict');
    return order;
  }

  private async publish(order: OrderRecord): Promise<void> {
    if (order.status === 'recovery_required' || order.status === 'hold_unknown') return;
    await this.ports.bus?.publish(
      'orderUpdated',
      {
        orderId: order.id,
        userId: order.userId,
        marketId: order.marketId,
        status: order.status,
        side: order.side,
        type: order.type,
        qty: formatAmount(order.qty),
        filledQty: formatAmount(order.filledQty),
        price: order.price == null ? null : formatAmount(order.price),
        clientOrderId: order.clientOrderId,
        ts: new Date().toISOString(),
      },
      { idempotencyKey: `trade.order.updated:${order.id}:${order.status}:${formatAmount(order.filledQty)}` },
    );
  }
}
