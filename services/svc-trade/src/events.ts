import { MemorySeenStore, idempotent, type EventBus, type SeenStore, type Subscription } from '@intafaced/events';
import type { TradeService } from './spot/trade-service.js';
import type { StopTriggerStore } from './spot/stop-trigger-door.js';
import { bindCloseSpotTrade } from './spot/close-position.js';

export interface MatchedFillsSink {
  ownsFill(fill: { makerOrderId: string; takerOrderId: string }): Promise<boolean>;
  settle(fill: {
    marketId: string;
    makerOrderId: string;
    takerOrderId: string;
    price: string;
    qty: string;
    sequence: number;
  }): Promise<void>;
  releaseCancelled(orderId: string, remainingQty: string): Promise<boolean>;
}

export async function subscribeMatchingEvents(
  bus: EventBus,
  trade: TradeService,
  store: SeenStore = new MemorySeenStore(),
  futures: { current: MatchedFillsSink | null } = { current: null },
  stops: Pick<StopTriggerStore, 'recordFired'> | null = null,
): Promise<Subscription[]> {
  bindCloseSpotTrade(trade);
  const filled = await bus.subscribe(
    'orderFilled',
    idempotent(
      async (payload) => {
        const sink = futures.current;
        if (sink && (await sink.ownsFill(payload))) {
          await sink.settle({
            marketId: payload.marketId,
            makerOrderId: payload.makerOrderId,
            takerOrderId: payload.takerOrderId,
            price: payload.price,
            qty: payload.qty,
            sequence: payload.sequence,
          });
          return;
        }
        await trade.settleFillEvent({
          marketId: payload.marketId,
          makerOrderId: payload.makerOrderId,
          takerOrderId: payload.takerOrderId,
          price: payload.price,
          qty: payload.qty,
          sequence: payload.sequence,
          makerAccountId: payload.makerAccountId,
          takerAccountId: payload.takerAccountId,
        });
      },
      store,
      'svc-trade',
    ),
    { durable: 'trade-fills' },
  );

  const cancelled = await bus.subscribe(
    'orderCancelled',
    idempotent(
      async (payload) => {
        if (futures.current && (await futures.current.releaseCancelled(payload.orderId, payload.remainingQty))) return;
        await trade.releaseOnCancelEvent(payload.orderId, payload.remainingQty, payload.reason);
      },
      store,
      'svc-trade',
    ),
    { durable: 'trade-cancels' },
  );

  if (!stops) return [filled, cancelled];

  const triggered = await bus.subscribe(
    'orderTriggered',
    idempotent(
      async (payload) => {
        await stops.recordFired(payload.orderId, {
          at: payload.ts,
          by: payload.triggerBy,
          referencePrice: payload.referencePrice,
          sequence: payload.sequence,
        });
      },
      store,
      'svc-trade',
    ),
    { durable: 'trade-triggers' },
  );

  return [filled, cancelled, triggered];
}
