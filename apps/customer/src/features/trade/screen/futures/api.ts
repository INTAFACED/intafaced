import { z } from 'zod';
import { positionSchema } from '@intafaced/exchange-contract/schemas';
import {
  conditionalOrderListSchema,
  entryProtectionListSchema,
  adlDisclosureSchema,
  adlEventSchema,
  calculatorSchema,
  collateralSchema,
  conditionalOrderSchema,
  fundingRateSchema,
  futuresExecutionPageSchema,
  futuresOrderSchema,
  futuresSplitSchema,
  gatedListSchema,
  marginCallSchema,
  marginSummarySchema,
  orderTypeCatalogueSchema,
  protectionSchema,
  reverseSchema,
  riskStopSchema,
  riskTiersSchema,
  tickerStripSchema,
  type ConditionalOrder,
  type EntryProtection,
} from '@intafaced/contracts/trade-futures-room';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import { listingSchema } from '../../trade-api';
import { positionPreviewSchema } from '../../tool-api';

export { ORDER_LABEL, FUTURES_ORDER_ORIGINS, FUTURES_EXECUTION_KINDS } from '@intafaced/contracts/trade-futures-room';
export type {
  TickerStrip,
  FundingRate,
  MarginCall,
  RiskStop,
  AdlDisclosure,
  AdlEvent,
  Collateral,
  MarginSummary,
  RiskTiers,
  CalculatorResult,
  EntryProtection,
  FuturesOrder,
  FuturesOrderOrigin,
  FuturesExecution,
  ConditionalOrder,
  Protection,
  OrderTypeEntry,
  OrderTypeCatalogue,
  GatedList,
  Reverse,
  FuturesSplit,
} from '@intafaced/contracts/trade-futures-room';

export interface RiskStopInput {
  symbol: string;
  positionId: string;
  level: string | null;
  clientRequestId: string;
}

export interface CalculatorInput {
  symbol: string;
  side: 'long' | 'short';
  size: string;
  entryPrice: string;
  leverage: string;
  exitPrice?: string;
}

export interface FuturesOrderQuery {
  scope: 'open' | 'history' | 'all';
  limit: number;
  symbol?: string;
  label?: string;
  origin?: string;
  before?: string;
}

export interface StopInput {
  symbol: string;
  kind: 'stop_market' | 'stop_limit' | 'trailing_stop';
  side: 'buy' | 'sell';
  quantity: string;
  triggerPrice?: string;
  limitPrice?: string;
  trailingDistance?: string;
  triggerSource: 'mark' | 'last' | 'index';
  clientOrderId: string;
}

export interface ProtectionInput {
  positionId: string;
  takeProfit: string | null;
  stopLoss: string | null;
  takeProfitQuantity?: string | null;
  stopLossQuantity?: string | null;
  clientRequestId: string;
}

const legBody = (price: string, quantity: string | null | undefined) => (quantity ? { price, quantity } : price);

export type PositionPreview = z.infer<typeof positionPreviewSchema>;
export type FuturesListing = z.infer<typeof listingSchema>;

export function isFuturesListing(listing: FuturesListing): boolean {
  return (listing.swap || listing.future) && !listing.paper;
}

export interface OpenInput {
  symbol: string;
  side: 'long' | 'short';
  size: string;
  leverage: string;
  collateralClass?: string;
  type: 'market' | 'limit';
  price?: string;
  priceCorrection?: 'adjust';
  split?: true;
  takeProfit?: string;
  stopLoss?: string;
  orderLabel?: string;
  confirmTier?: number;
  clientOpenId: string;
}

export interface ReverseRequest {
  positionId: string;
  symbol: string;
  clientRequestId: string;
  confirmTier?: number;
}

export interface ReduceInput {
  symbol: string;
  side: 'buy' | 'sell';
  size: string;
  type: 'market' | 'limit';
  price?: string;
  priceCorrection?: 'adjust';
  clientOrderId: string;
  orderLabel?: string;
}

export interface PlaceOrderInput {
  symbol: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  amount: string;
  price?: string;
  leverage?: string;
  reduceOnly?: boolean;
  clientOrderId: string;
  collateralClass?: string;
  priceCorrection?: 'adjust';
  confirmTier?: number;
  takeProfit?: string;
  stopLoss?: string;
  orderLabel?: string;
}

export interface PreviewInput {
  symbol: string;
  side: 'long' | 'short';
  size: string;
  leverage: string;
  collateralClass?: string;
  type?: 'market' | 'limit';
  limitPrice?: string;
  priceCorrection?: 'adjust';
}

export function createFuturesApi(api: ApiClient) {
  return {
    markets: (signal?: AbortSignal) => api.rest('/markets', z.array(listingSchema), { query: { limit: 500 }, signal }),
    ticker: (symbol: string, signal?: AbortSignal) => api.rest('/futures/ticker', tickerStripSchema, { query: { symbol }, signal }),
    fundingRate: (symbol: string, signal?: AbortSignal) =>
      api.rest(`/funding-rate/${encodeURIComponent(symbol)}`, fundingRateSchema, { signal }),
    preview: (input: PreviewInput, signal?: AbortSignal) =>
      api.rest('/positions/preview', positionPreviewSchema, { method: 'POST', body: { ...input, marginMode: 'isolated' }, signal }),
    collateral: (signal?: AbortSignal) => api.rest('/futures/collateral', collateralSchema, { signal }),
    marginSummary: (asset: string, signal?: AbortSignal) =>
      api.rest('/futures/margin-summary', marginSummarySchema, { query: { asset }, signal }),
    tiers: (symbol: string, signal?: AbortSignal) => api.rest('/futures/tiers', riskTiersSchema, { query: { symbol }, signal }),
    calculate: (input: CalculatorInput) =>
      api.rest('/futures/calculator', calculatorSchema, { method: 'POST', body: { ...input, marginMode: 'isolated' } }),
    placeOrder: (input: PlaceOrderInput) =>
      api.rest('/futures/orders', futuresOrderSchema, { method: 'POST', body: { ...input, marginMode: 'isolated' } }),
    placeSplit: (input: PlaceOrderInput) =>
      api.rest('/futures/orders/split', futuresSplitSchema, { method: 'POST', body: { ...input, marginMode: 'isolated' } }),
    cancelOrder: (orderId: string) => api.rest(`/futures/orders/${encodeURIComponent(orderId)}`, futuresOrderSchema, { method: 'DELETE' }),
    orders: (scope: 'open' | 'all', signal?: AbortSignal) =>
      api.rest('/futures/orders', z.array(futuresOrderSchema), { query: { scope, limit: 100 }, signal }),
    orderPage: (query: FuturesOrderQuery, signal?: AbortSignal) =>
      api.rest('/futures/orders', z.array(futuresOrderSchema), { query: { ...query }, signal }),
    order: (orderId: string, signal?: AbortSignal) =>
      api.rest(`/futures/orders/${encodeURIComponent(orderId)}`, futuresOrderSchema, { signal }),
    executions: (query: { limit: number; symbol?: string; kind?: string; orderId?: string; before?: string }, signal?: AbortSignal) =>
      api.rest('/futures/executions', futuresExecutionPageSchema, { query: { ...query }, signal }),
    ordersOn: (symbol: string) => api.rest('/futures/orders', z.array(futuresOrderSchema), { query: { scope: 'all', limit: 500, symbol } }),
    orderTypes: (signal?: AbortSignal) => api.rest('/futures/order-types', orderTypeCatalogueSchema, { query: { limit: 50 }, signal }),
    gatedList: (signal?: AbortSignal) => api.rest('/account/gated-list', gatedListSchema, { signal }),
    positions: (signal?: AbortSignal) => api.rest('/positions', z.array(positionSchema), { signal }),
    closed: (signal?: AbortSignal) => api.rest('/positions/closed', z.array(positionSchema), { query: { limit: 100 }, signal }),
    position: (id: string, signal?: AbortSignal) => api.rest(`/positions/${encodeURIComponent(id)}`, positionSchema, { signal }),
    close: (id: string, input: { quantity: string; clientCloseId: string }) =>
      api.rest(`/positions/${encodeURIComponent(id)}/close`, positionSchema, {
        method: 'POST',
        body: { quantity: input.quantity, clientCloseId: input.clientCloseId },
      }),
    setLeverage: (input: { symbol: string; positionId: string; leverage: string; clientAdjustmentId: string }) =>
      api.rest('/futures/leverage', positionSchema, { method: 'POST', body: input }),
    addMargin: (input: { symbol: string; positionId: string; amount: string; clientAdjustmentId: string }) =>
      api.rest('/positions/margin', positionSchema, { method: 'POST', body: { ...input, collateralClass: 'cash' } }),
    reduceMargin: (input: { symbol: string; positionId: string; amount: string; clientAdjustmentId: string }) =>
      api.rest('/positions/margin/reduce', positionSchema, { method: 'POST', body: input }),
    conditionalOrders: async (signal?: AbortSignal): Promise<ApiResult<ConditionalOrder[]>> => {
      const read = await api.rest('/futures/conditional-orders', conditionalOrderListSchema, { signal });
      return read.ok ? { ...read, data: read.data.orders } : read;
    },
    entryProtections: async (signal?: AbortSignal): Promise<ApiResult<EntryProtection[]>> => {
      const read = await api.rest('/futures/entry-protection', entryProtectionListSchema, { signal });
      return read.ok ? { ...read, data: read.data.protections } : read;
    },
    conditionalOrder: (id: string, signal?: AbortSignal) =>
      api.rest(`/futures/conditional-orders/${encodeURIComponent(id)}`, conditionalOrderSchema, { signal }),
    reverse: (input: ReverseRequest) =>
      api.rest(`/positions/${encodeURIComponent(input.positionId)}/reverse`, reverseSchema, {
        method: 'POST',
        body: { clientRequestId: input.clientRequestId, ...(input.confirmTier !== undefined ? { confirmTier: input.confirmTier } : {}) },
      }),
    createConditional: (input: StopInput) =>
      api.rest('/futures/conditional-orders', conditionalOrderSchema, {
        method: 'POST',
        body: {
          market: input.symbol,
          kind: input.kind,
          side: input.side,
          quantity: input.quantity,
          ...(input.triggerPrice !== undefined ? { triggerPrice: input.triggerPrice } : {}),
          ...(input.limitPrice !== undefined ? { limitPrice: input.limitPrice } : {}),
          ...(input.trailingDistance !== undefined ? { trailingDistance: input.trailingDistance } : {}),
          reduceOnly: true,
          triggerSource: input.triggerSource,
          clientOrderId: input.clientOrderId,
        },
      }),
    cancelConditional: (id: string) =>
      api.rest(`/futures/conditional-orders/${encodeURIComponent(id)}`, conditionalOrderSchema, { method: 'DELETE' }),
    setProtection: (input: ProtectionInput) =>
      api.rest(`/positions/${encodeURIComponent(input.positionId)}/protection`, protectionSchema, {
        method: 'PUT',
        body: {
          ...(input.takeProfit ? { takeProfit: legBody(input.takeProfit, input.takeProfitQuantity) } : {}),
          ...(input.stopLoss ? { stopLoss: legBody(input.stopLoss, input.stopLossQuantity) } : {}),
          clientRequestId: input.clientRequestId,
        },
      }),
    riskStop: (positionId: string, signal?: AbortSignal) =>
      api.rest(`/positions/${encodeURIComponent(positionId)}/risk-stop`, riskStopSchema, { signal }),
    setRiskStop: (input: RiskStopInput) =>
      api.rest(`/positions/${encodeURIComponent(input.positionId)}/risk-stop`, riskStopSchema, {
        method: 'PUT',
        body: { level: input.level, clientRequestId: input.clientRequestId },
      }),
    marginCall: (positionId: string, signal?: AbortSignal) =>
      api.rest(`/positions/${encodeURIComponent(positionId)}/margin-call`, marginCallSchema, { signal }),
    adlDisclosure: (signal?: AbortSignal) => api.rest('/futures/adl-disclosure', adlDisclosureSchema, { signal }),
    adlEvents: (signal?: AbortSignal) => api.rest('/futures/adl-events', z.array(adlEventSchema), { query: { limit: 100 }, signal }),
  };
}
export type FuturesApi = ReturnType<typeof createFuturesApi>;
