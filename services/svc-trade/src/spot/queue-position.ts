import type { Principal } from '@intafaced/auth';
import { div, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { MatchingNoBookError, MatchingUnavailableError, type EngineL3Queue } from './matching-client.js';
import { TradeError, type OrderRecord, type OrderSide } from './types.js';

const QUEUE_FILL_METHOD = 'traded_through_window' as const;
export const TRADE_QUEUE_PROBABILITY_UNSET = 'trade.queue_probability_unset' as const;
const QUEUE_PROBABILITY_UNSET_MESSAGE =
  'the owner has not set the queue fill window, so no chance of a fill is estimated; the queue position stands alone';

const ESTIMATE_PLACES = 4n;
const ONE = parseAmount('1');
const ESTIMATE_STEP = 10n ** (18n - ESTIMATE_PLACES);

export interface QueuePlace {
  readonly ordersAhead: number;
  readonly sizeAhead: Amount;
  readonly remaining: Amount;
}

export function placeInQueue(queue: EngineL3Queue, side: OrderSide, price: Amount, orderId: string): QueuePlace | null {
  const levels = side === 'buy' ? queue.bids : queue.asks;
  const level = levels.find((row) => parseAmount(row.price) === price);
  if (!level) return null;
  const mine = level.orders.find((row) => row.orderId === orderId);
  if (!mine) return null;
  let ordersAhead = 0;
  let sizeAhead = 0n;
  for (const row of level.orders) {
    if (row.orderId === orderId || row.sequence >= mine.sequence) continue;
    ordersAhead += 1;
    sizeAhead += parseAmount(row.remaining);
  }
  return { ordersAhead, sizeAhead, remaining: parseAmount(mine.remaining) };
}

export function fillEstimate(place: QueuePlace, tradedThrough: Amount): string {
  const toClear = place.sizeAhead + place.remaining;
  if (toClear <= 0n) return formatAmount(ONE);
  const ratio = tradedThrough >= toClear ? ONE : div(tradedThrough, toClear, 'floor');
  return formatAmount((ratio / ESTIMATE_STEP) * ESTIMATE_STEP);
}

export interface QueuePositionView {
  readonly orderId: string;
  readonly marketId: string;
  readonly symbol: string;
  readonly side: OrderSide;
  readonly price: string;
  readonly ordersAhead: number;
  readonly sizeAhead: string;
  readonly remaining: string;
  readonly asOfSequence: number;
  readonly source: 'native_l3';
  readonly fillProbability?: string;
  readonly fillProbabilityBasis?: {
    readonly method: typeof QUEUE_FILL_METHOD;
    readonly windowSeconds: number;
    readonly tradedThrough: string;
    readonly sizeToFill: string;
  };
  readonly fillProbabilityRefused?: { readonly code: typeof TRADE_QUEUE_PROBABILITY_UNSET; readonly message: string };
}

function presentQueuePosition(input: {
  readonly orderId: string;
  readonly marketId: string;
  readonly symbol: string;
  readonly side: OrderSide;
  readonly price: Amount;
  readonly place: QueuePlace;
  readonly asOfSequence: number;
  readonly estimate: { readonly windowSeconds: number; readonly tradedThrough: Amount } | null;
}): QueuePositionView {
  const { place } = input;
  const base = {
    orderId: input.orderId,
    marketId: input.marketId,
    symbol: input.symbol,
    side: input.side,
    price: formatAmount(input.price),
    ordersAhead: place.ordersAhead,
    sizeAhead: formatAmount(place.sizeAhead),
    remaining: formatAmount(place.remaining),
    asOfSequence: input.asOfSequence,
    source: 'native_l3' as const,
  };
  if (!input.estimate) {
    return { ...base, fillProbabilityRefused: { code: TRADE_QUEUE_PROBABILITY_UNSET, message: QUEUE_PROBABILITY_UNSET_MESSAGE } };
  }
  return {
    ...base,
    fillProbability: fillEstimate(place, input.estimate.tradedThrough),
    fillProbabilityBasis: {
      method: QUEUE_FILL_METHOD,
      windowSeconds: input.estimate.windowSeconds,
      tradedThrough: formatAmount(input.estimate.tradedThrough),
      sizeToFill: formatAmount(place.sizeAhead + place.remaining),
    },
  };
}

const QUEUE_L3_LEVELS = 500;

export interface QueuePositionDeps {
  getOrder(principal: Principal, orderId: string): Promise<OrderRecord>;
  marketById(marketId: string): Promise<{ readonly symbol: string } | null>;
  l3Queue(marketId: string, limit: number): Promise<EngineL3Queue>;
  queueFillWindowSeconds(): Promise<number | null>;
  tradedThrough(marketId: string, side: OrderSide, price: Amount, sinceMs: number): Promise<Amount>;
  now(): Date;
}

export async function readQueuePosition(deps: QueuePositionDeps, principal: Principal, orderId: string): Promise<QueuePositionView> {
  const order = await deps.getOrder(principal, orderId);
  if (order.status !== 'open' || order.price === null) {
    throw new TradeError(`order ${orderId} is not resting in the book`, 'trade.order_not_open');
  }
  let queue: EngineL3Queue;
  try {
    queue = await deps.l3Queue(order.marketId, QUEUE_L3_LEVELS);
  } catch (err) {
    if (err instanceof MatchingUnavailableError || err instanceof MatchingNoBookError) {
      const wrapped = new TradeError('Order book queue is temporarily unavailable', 'trade.queue_unavailable');
      wrapped.cause = err;
      throw wrapped;
    }
    throw err;
  }
  const place = placeInQueue(queue, order.side, order.price, order.id);
  if (!place) {
    const side = order.side === 'buy' ? queue.bids : queue.asks;
    if (side.length >= QUEUE_L3_LEVELS) throw new TradeError(`order ${orderId} is past the queue page`, 'trade.queue_unavailable');
    throw new TradeError(`order ${orderId} is not resting in the book`, 'trade.order_not_open');
  }
  const [market, windowSeconds] = await Promise.all([deps.marketById(order.marketId), deps.queueFillWindowSeconds()]);
  const estimate =
    windowSeconds === null
      ? null
      : {
          windowSeconds,
          tradedThrough: await deps.tradedThrough(order.marketId, order.side, order.price, deps.now().getTime() - windowSeconds * 1000),
        };
  return presentQueuePosition({
    orderId: order.id,
    marketId: order.marketId,
    symbol: market?.symbol ?? order.marketId,
    side: order.side,
    price: order.price,
    place,
    asOfSequence: queue.sequence,
    estimate,
  });
}
