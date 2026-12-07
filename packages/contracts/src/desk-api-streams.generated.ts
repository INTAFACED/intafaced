// GENERATED from the desk design's recorded routes and specs (design commit 61e38e1) by the
// private contract generator. Do not edit by hand: change the route table and generate again.

import { z } from 'zod';
import { absent, decimal, isoDateTime, sourced } from './desk-api-kit.js';

/**
 * Market data: one socket to svc-ws's multiplexed door; svc-ws reads the venue's own stream once for everybody.
 * Candle and trade fields from the design's recorded frame spec; the quote frame from its quote model (designed: no quote
 * frame was recorded); the extended-hours trade is absent (equities-only).
 */
export const marketDataFrameSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('candle'),
      symbol: sourced(z.string(), 'svc-ws:candles channel market'),
      interval: sourced(z.string(), 'svc-ws:candles channel interval'),
      time: sourced(z.number().int().nonnegative(), 'svc-ws:candle.t (hyperliquid candle t)'),
      open: sourced(decimal, 'svc-ws:candle.o'),
      high: sourced(decimal, 'svc-ws:candle.h'),
      low: sourced(decimal, 'svc-ws:candle.l'),
      close: sourced(decimal, 'svc-ws:candle.c'),
      volume: sourced(decimal, 'svc-ws:candle.v'),
      vwap: absent('not-offered', 'decimal'),
      count: sourced(z.number().int().nullable(), 'hyperliquid:candle.n (svc-ws does not relay it yet)'),
    })
    .strict(),
  z
    .object({
      kind: z.literal('trade'),
      symbol: sourced(z.string(), 'svc-ws:trades channel market'),
      tradeId: sourced(z.string(), "svc-ws:trade.tradeId (the venue's trade id)"),
      time: sourced(z.number().int().nonnegative(), 'svc-ws:trade.ts'),
      price: sourced(decimal, 'svc-ws:trade.price'),
      size: sourced(decimal, 'svc-ws:trade.quantity'),
      side: sourced(z.enum(['buy', 'sell']).nullable(), "svc-ws:trade.side (the taker's)"),
      extendedHours: absent('equities-only', 'bool'),
    })
    .strict(),
  z
    .object({
      kind: z.literal('quote'),
      symbol: sourced(z.string(), 'svc-ws:book channel market'),
      time: sourced(z.number().int().nonnegative(), 'svc-ws:book frame arrival'),
      bidPrice: sourced(decimal.nullable(), 'svc-ws:book bids[0] price'),
      bidSize: sourced(decimal.nullable(), 'svc-ws:book bids[0] size'),
      askPrice: sourced(decimal.nullable(), 'svc-ws:book asks[0] price'),
      askSize: sourced(decimal.nullable(), 'svc-ws:book asks[0] size'),
      lastTradePrice: absent('not-offered', 'decimal'),
      previousClose: absent('not-offered', 'decimal'),
      volume: absent('not-offered', 'decimal'),
    })
    .strict(),
]);
export type MarketDataFrame = z.infer<typeof marketDataFrameSchema>;

/** What the desk sends on the market-data socket: our svc-ws multiplex protocol. */
export const marketDataRequestSchema = z
  .object({
    op: z.enum(['subscribe', 'unsubscribe', 'resync']),
    id: z.string().optional(),
    channels: z
      .array(z.object({ ch: z.enum(['book', 'trades', 'candles']), market: z.string(), interval: z.string().optional() }).strict())
      .min(1),
  })
  .strict();

/** Order and alert events: no browser socket carries them yet: svc-ws has no per-user channel, so the desk polls orders.recent and alerts.history. */
export const accountEventSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('order'),
      id: sourced(z.string(), 'hyperliquid:orderUpdates.order.oid'),
      symbol: sourced(z.string(), 'hyperliquid:orderUpdates.order.coin'),
      side: sourced(z.enum(['buy', 'sell']), 'hyperliquid:orderUpdates.order.side'),
      type: sourced(z.string(), 'hyperliquid:orderUpdates.order.orderType'),
      quantity: sourced(decimal, 'hyperliquid:orderUpdates.order.origSz'),
      limitPrice: sourced(decimal, 'hyperliquid:orderUpdates.order.limitPx'),
      timeInForce: sourced(z.string().nullable(), 'hyperliquid:orderUpdates.order.tif'),
      session: absent('equities-only', 'string'),
      status: sourced(z.string(), 'hyperliquid:orderUpdates.status (mapOrderStatus)'),
      createdAt: sourced(z.number().int().nonnegative(), 'hyperliquid:orderUpdates.order.timestamp'),
      filledQuantity: sourced(decimal, 'hyperliquid:orderUpdates origSz - sz'),
      averagePrice: sourced(decimal.nullable(), 'hyperliquid:userFills (size-weighted px)'),
    })
    .strict(),
  z
    .object({
      kind: z.literal('priceAlert'),
      alertId: sourced(z.string(), 'svc-notify:alert.id'),
      symbol: sourced(z.string(), 'svc-notify:alert.symbol'),
      price: sourced(decimal, 'svc-notify:alert.price'),
      triggeredAt: sourced(isoDateTime, 'svc-notify:alert trigger time'),
    })
    .strict(),
  z
    .object({
      kind: z.literal('indicatorAlert'),
      alertId: absent('not-offered', 'string'),
      symbol: absent('not-offered', 'string'),
      indicator: absent('not-offered', 'string'),
      triggeredAt: absent('not-offered', 'datetime'),
    })
    .strict(),
]);
export type AccountEvent = z.infer<typeof accountEventSchema>;

/** The two WebSocket surfaces and where each is carried in our back end. */
export const DESK_STREAMS = [
  { id: 'marketData', carriedBy: 'svc-ws /ws/stream (book, trades and candles channels)', relayed: true, frame: marketDataFrameSchema },
  {
    id: 'accountEvents',
    carriedBy: 'hyperliquid user stream (orderUpdates, userFills) and svc-notify alert triggers',
    relayed: false,
    frame: accountEventSchema,
  },
] as const;
