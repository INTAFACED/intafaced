import type { EventBus, Subscription } from '@intafaced/events';
import type { HubLogger } from '../depth/hub.js';
import type { PrivateOrderHub } from './hub.js';
import type { PositionsStream } from './positions-stream.js';

async function subscribePrivateOrders(input: {
  bus: EventBus;
  hub: PrivateOrderHub;
  durable: string;
  log?: HubLogger;
}): Promise<Subscription> {
  const { bus, hub, durable, log } = input;

  return bus
    .subscribe(
      'orderUpdated',
      (payload) => {
        hub.publish({
          orderId: payload.orderId,
          userId: payload.userId,
          marketId: payload.marketId,
          status: payload.status,
          side: payload.side,
          type: payload.type,
          qty: payload.qty,
          filledQty: payload.filledQty,
          price: payload.price,
          clientOrderId: payload.clientOrderId,
          ts: payload.ts,
        });
      },
      { durable },
    )
    .then((sub) => {
      log?.info({ durable, subject: 'orderUpdated' }, 'ws: private orders subscribed');
      return sub;
    });
}

async function subscribePrivateFills(input: {
  bus: EventBus;
  hub: PrivateOrderHub;
  durable: string;
  log?: HubLogger;
}): Promise<Subscription> {
  const { bus, hub, durable, log } = input;

  return bus
    .subscribe(
      'fillSettled',
      (payload) => {
        hub.publishFill({
          fillId: payload.fillId,
          orderId: payload.orderId,
          userId: payload.userId,
          marketId: payload.marketId,
          side: payload.side,
          liquidity: payload.liquidity,
          price: payload.price,
          qty: payload.qty,
          quoteAmount: payload.quoteAmount,
          feeAsset: payload.feeAsset,
          feeAmount: payload.feeAmount,
          feeBps: payload.feeBps,
          sequence: payload.sequence,
          ts: payload.ts,
        });
      },
      { durable },
    )
    .then((sub) => {
      log?.info({ durable, subject: 'fillSettled' }, 'ws: private fills subscribed');
      return sub;
    });
}

async function subscribePrivatePositions(input: {
  bus: EventBus;
  hub: PrivateOrderHub;
  durable: string;
  log?: HubLogger;
  positions?: PositionsStream;
}): Promise<Subscription> {
  const { bus, hub, durable, log, positions } = input;

  return bus
    .subscribe(
      'positionUpdated',
      (payload) => {
        if (positions) positions.ingest(payload);
        hub.publishPosition({
          positionId: payload.positionId,
          userId: payload.userId,
          marketId: payload.marketId,
          symbol: payload.symbol,
          status: payload.status,
          side: payload.side,
          contracts: payload.contracts,
          entryPrice: payload.entryPrice,
          markPrice: payload.markPrice,
          notional: payload.notional,
          leverage: payload.leverage,
          collateral: payload.collateral,
          unrealizedPnl: payload.unrealizedPnl,
          realizedPnl: payload.realizedPnl,
          liquidationPrice: payload.liquidationPrice,
          marginMode: payload.marginMode,
          fundingPaid: payload.fundingPaid,
          closingReason: payload.closingReason ?? null,
          ts: payload.ts,
        });
      },
      { durable },
    )
    .then((sub) => {
      log?.info({ durable, subject: 'positionUpdated' }, 'ws: private positions subscribed');
      return sub;
    });
}

async function subscribePrivateBalances(input: {
  bus: EventBus;
  hub: PrivateOrderHub;
  durable: string;
  log?: HubLogger;
}): Promise<Subscription> {
  const { bus, hub, durable, log } = input;

  return bus
    .subscribe(
      'venueBalanceChanged',
      (payload) => {
        hub.publishBalance({
          changeId: payload.changeId,
          userId: payload.userId,
          venueId: payload.venueId,
          owner: payload.owner,
          subAccount: payload.subAccount,
          asset: payload.asset,
          source: payload.source,
          sourceId: payload.sourceId,
          change: payload.change,
          total: payload.total,
          ts: payload.ts,
        });
      },
      { durable },
    )
    .then((sub) => {
      log?.info({ durable, subject: 'venueBalanceChanged' }, 'ws: private balances subscribed');
      return sub;
    });
}

export interface PrivateAttachments {
  readonly orders: Subscription;
  readonly fills: Subscription;
  readonly positions: Subscription;
  readonly balances: Subscription;
}

/** Written out in full, because the message bus of a real server lets a service listen only under the names in its code (tooling/host/bus.mjs). */
const NAMES = {
  orders: 'ws-private-orders',
  fills: 'ws-private-orders-fills',
  positions: 'ws-private-orders-positions',
  balances: 'ws-private-orders-balances',
};

export async function tryAttachPrivate(input: {
  bus: EventBus;
  hub: PrivateOrderHub;
  log?: HubLogger;
  positions?: PositionsStream;
}): Promise<PrivateAttachments | null> {
  let orders: Subscription | null = null;
  let fills: Subscription | null = null;
  let positions: Subscription | null = null;
  let balances: Subscription | null = null;
  try {
    orders = await subscribePrivateOrders({ ...input, durable: NAMES.orders });
    fills = await subscribePrivateFills({ ...input, durable: NAMES.fills });
    input.positions?.markSourceAttached(true);
    positions = await subscribePrivatePositions({ ...input, durable: NAMES.positions });
    balances = await subscribePrivateBalances({ ...input, durable: NAMES.balances });
    return { orders, fills, positions, balances };
  } catch (err) {
    input.positions?.markSourceAttached(false);
    await orders?.unsubscribe().catch(() => undefined);
    await fills?.unsubscribe().catch(() => undefined);
    await positions?.unsubscribe().catch(() => undefined);
    await balances?.unsubscribe().catch(() => undefined);
    input.log?.warn({ err: String(err) }, 'ws: private bus subscribe failed — trade tape still attached; private half will retry');
    return null;
  }
}
