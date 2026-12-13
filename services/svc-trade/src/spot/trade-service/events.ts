import type { EventBus } from '@intafaced/events';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { withMoneySpan } from '../../tracing.js';
import { ocoLegParent, settlementOrderId } from '../oco-legs.js';
import { recoverMatchingAccountId } from '../../mm/fill-account.js';
import { TradeError, type OrderRecord, type OrderStatus } from '../types.js';
import type { TradeServiceInternal } from '../trade-service.js';
import { keepEngineLeft } from './fill-booking.js';

type PublishingService = TradeServiceInternal & { readonly bus: EventBus };

export async function publishXp(svc: PublishingService, order: OrderRecord, status: OrderStatus): Promise<void> {
  await svc.bus.publish(
    'xpEarned',
    {
      userId: order.userId,
      sourceModule: 'trade',
      action: status === 'filled' ? 'order.filled' : 'order.partially_filled',
      xpDelta: status === 'filled' ? 10 : 5,
      meta: { orderId: order.id, marketId: order.marketId },
    },
    { idempotencyKey: `trade.order.xp:${order.id}` },
  );
}

export async function publishOrderUpdated(svc: PublishingService, order: OrderRecord): Promise<void> {
  if (order.status === 'recovery_required' || order.status === 'hold_unknown') return;
  await svc.bus.publish(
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

export async function settleFillEvent(
  svc: TradeServiceInternal,
  input: {
    marketId: string;
    makerOrderId: string;
    takerOrderId: string;
    price: string;
    qty: string;
    sequence: number;
    makerAccountId?: string;
    takerAccountId?: string;
  },
): Promise<void> {
  const market = await svc.marketById(input.marketId);
  if (!market) throw new TradeError(`market ${input.marketId} not found`, 'trade.market_not_found');

  const taker = await svc.findOrder(settlementOrderId(input.takerOrderId));
  if (!taker) throw new TradeError(`order ${input.takerOrderId} not found`, 'trade.order_not_found');

  const makerRow = await svc.findOrder(settlementOrderId(input.makerOrderId));
  const makerAccountId = recoverMatchingAccountId({
    eventAccountId: input.makerAccountId,
    orderUserId: makerRow?.userId,
  });
  const takerAccountId = recoverMatchingAccountId({
    eventAccountId: input.takerAccountId,
    orderUserId: taker.userId,
  });

  await withMoneySpan(
    'trade.settleFillEvent',
    { operation: 'settle_fill', marketId: input.marketId, symbol: market.symbol, qty: input.qty },
    async () => {
      await svc.settleFill(market, {
        sequence: input.sequence,
        makerOrderId: input.makerOrderId,
        makerAccountId,
        takerOrderId: input.takerOrderId,
        takerAccountId,
        takerSide: taker.side,
        price: input.price,
        qty: input.qty,
      });
      await svc.finalizeIfComplete(settlementOrderId(input.makerOrderId));
      await svc.finalizeIfComplete(settlementOrderId(input.takerOrderId));
    },
  );
}

export async function releaseOnCancelEvent(
  svc: TradeServiceInternal,
  orderId: string,
  remainingQty: string,
  reason?: string,
): Promise<void> {
  await withMoneySpan('trade.releaseOnCancelEvent', { operation: 'release_hold', orderId }, async () => {
    if (ocoLegParent(orderId) !== null) return;
    await keepEngineLeft(svc.sql, { orderId, remainingQty, reason });
    const engineReason = reason === 'requested' ? undefined : reason;
    await svc.finalize(orderId, engineReason === 'expired' ? 'expired' : 'cancelled', engineReason, {
      engineLeftQty: parseAmount(remainingQty),
    });
  });
}
