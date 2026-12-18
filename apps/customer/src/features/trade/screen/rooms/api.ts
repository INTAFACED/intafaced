import { z } from 'zod';
import { decimalSchema } from '../../../../shared/money';
import {
  deskStatusSchema,
  rfqBoardSchema,
  optionsPolicySchema,
  greeksSchema,
  batchSchema,
  icebergAnswerSchema,
} from '@intafaced/contracts/trade-rooms';
import type { ApiClient } from '../../../../shared/api';
import { otcFillSchema, otcQuoteSchema } from '../../tool-api';
import { listingSchema } from '../../trade-api';
import {
  TRADE_ALGO_PROGRESS,
  TRADE_ALGO_PREVIEW_TWAP_SIZES,
  TRADE_ALGO_RESULT,
  TRADE_ALGO_GET,
  TRADE_ALGO_POLICY,
  TRADE_ALGO_CREATE_TWAP,
  TRADE_ALGO_LIST,
  TRADE_ALGO_PAUSE,
  TRADE_ALGO_RESUME,
  TRADE_ALGO_CANCEL,
} from '@intafaced/contracts/trade-algo-procedures';
import {
  TRADE_OTC_MAKERS_LIST,
  TRADE_OTC_SETTLE,
  TRADE_OTC_CONVERT_BOUNDS,
  TRADE_OTC_CONVERT_QUOTE,
  TRADE_OTC_DESK_STATUS,
} from '@intafaced/contracts/trade-otc-procedures';
import {
  TRADE_RFQ_GET,
  TRADE_RFQ_ACCEPT,
  TRADE_RFQ_EXPIRE,
  TRADE_RFQ_QUOTE,
  TRADE_RFQ_BOARD,
} from '@intafaced/contracts/trade-rfq-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';
import { callAs } from '../../../../shared/api';
import {
  TRADE_OPTIONS_CATALOGUE,
  TRADE_OPTIONS_PAPER_ACCOUNT,
  TRADE_OPTIONS_PAPER_POSITIONS,
  TRADE_OPTIONS_POLICY,
} from '@intafaced/contracts/trade-options-procedures';

export type {
  AlgoResult,
  AlgoListPage,
  OtcMakers,
  DeskStatus,
  RfqBoard,
  RfqBoardStatus,
  ConvertBounds,
  OptionsPolicy,
  BatchItem,
} from '@intafaced/contracts/trade-rooms';

export type OptionQuote = ProcedureOutput<typeof TRADE_OPTIONS_CATALOGUE>['rows'][number];
export type PaperOptionsAccount = ProcedureOutput<typeof TRADE_OPTIONS_PAPER_ACCOUNT>;
export type PaperOptionPosition = ProcedureOutput<typeof TRADE_OPTIONS_PAPER_POSITIONS>[number];
export type PovBasis = 'traded_volume' | 'opposite_liquidity';

const ALGO_LIST_PAGE = 50;
export type AlgoParent = ProcedureOutput<typeof TRADE_ALGO_CREATE_TWAP> &
  Partial<Pick<ProcedureOutput<typeof TRADE_ALGO_GET>, 'children' | 'plannedSliceQtys'>>;
export type AlgoPolicy = ProcedureOutput<typeof TRADE_ALGO_POLICY>;
export type AlgoProgress = ProcedureOutput<typeof TRADE_ALGO_PROGRESS>;

export type OtcConvertQuote = ProcedureOutput<typeof TRADE_OTC_CONVERT_QUOTE>;
export type RfqQuote = z.infer<typeof otcQuoteSchema>;
export type RfqFill = z.infer<typeof otcFillSchema> & { fillId: string; takerOrderId: string; makerOrderId: string };

const listedMarketSchema = listingSchema.extend({
  optionType: z.enum(['call', 'put']).nullish(),
  strike: decimalSchema.nullish(),
  expiryDatetime: z.string().nullish(),
  contractSize: decimalSchema.nullish(),
});
export type ListedMarket = z.infer<typeof listedMarketSchema>;

export interface IcebergOrder {
  symbol: string;
  side: 'buy' | 'sell';
  amount: string;
  price: string;
  displayQty: string;
  clientOrderId: string;
  lead?: false;
}

export interface CreateTwapInput {
  symbol: string;
  side: 'buy' | 'sell';
  totalQty: string;
  durationMs: number;
  sliceIntervalMs: number;
  kind: 'twap' | 'vwap' | 'pov' | 'chase';
  clientAlgoId: string;
  limitPrice?: string;
  participationBps?: number;
  povBasis?: PovBasis;
  randomSeed?: number;
  triggerPrice?: string;
  chaseDistanceBps?: number;
}

export interface PreviewSizesInput {
  symbol: string;
  totalQty: string;
  durationMs: number;
  sliceIntervalMs: number;
  randomSeed?: number;
}

export interface BatchOrder {
  symbol: string;
  type: 'limit';
  side: 'buy' | 'sell';
  amount: string;
  price: string;
  timeInForce: 'GTC' | 'PO';
  postOnly?: boolean;
  clientOrderId: string;
}

export interface GreeksInput {
  right: 'call' | 'put';
  spot: string;
  strike: string;
  volatility: string;
  timeToExpiry: string;
  riskFreeRate: string;
  dividendYield: string;
}

export function createRoomApi(api: ApiClient) {
  return {
    algoPolicy: (signal?: AbortSignal) => api.call(TRADE_ALGO_POLICY, undefined, { signal }),
    algoCreate: (input: CreateTwapInput) => api.call(TRADE_ALGO_CREATE_TWAP, input),
    algoGet: (algoId: string, signal?: AbortSignal) => api.call(TRADE_ALGO_GET, { algoId }, { signal }),
    algoPreviewSizes: (input: PreviewSizesInput) => api.call(TRADE_ALGO_PREVIEW_TWAP_SIZES, input),
    algoResult: (algoId: string, signal?: AbortSignal) => api.call(TRADE_ALGO_RESULT, { algoId }, { signal }),
    algoList: (signal?: AbortSignal) => api.call(TRADE_ALGO_LIST, { limit: ALGO_LIST_PAGE }, { signal }),
    algoProgress: (algoId: string, signal?: AbortSignal) => api.call(TRADE_ALGO_PROGRESS, { algoId }, { signal }),
    algoAction: (action: 'pause' | 'resume' | 'cancel', algoId: string) =>
      action === 'pause'
        ? api.call(TRADE_ALGO_PAUSE, { algoId })
        : action === 'resume'
          ? api.call(TRADE_ALGO_RESUME, { algoId })
          : api.call(TRADE_ALGO_CANCEL, { algoId }),
    deskStatus: (signal?: AbortSignal) => callAs(api, TRADE_OTC_DESK_STATUS, undefined, deskStatusSchema, { signal }),
    otcMakers: (signal?: AbortSignal) => api.call(TRADE_OTC_MAKERS_LIST, undefined, { signal }),
    otcConvertBounds: (signal?: AbortSignal) => api.call(TRADE_OTC_CONVERT_BOUNDS, undefined, { signal }),
    otcConvertQuote: (input: { flow: 'convert'; side: 'buy' | 'sell'; baseAsset: string; quoteAsset: string; qty: string }) =>
      api.call(TRADE_OTC_CONVERT_QUOTE, input),
    rfqQuote: (input: { side: 'buy' | 'sell'; baseAsset: string; quoteAsset: string; qty: string; makerIds: string[]; makerId?: string }) =>
      callAs(api, TRADE_RFQ_QUOTE, input, otcQuoteSchema),
    rfqGet: (quoteId: string, signal?: AbortSignal) => api.call(TRADE_RFQ_GET, { quoteId }, { signal }),
    rfqBoard: (window: { from: string; to: string; limit: number }, signal?: AbortSignal) =>
      callAs(api, TRADE_RFQ_BOARD, window, rfqBoardSchema, { signal }),
    rfqAccept: (quoteId: string, assertedPrice: string) => api.call(TRADE_RFQ_ACCEPT, { quoteId, assertedPrice }),
    rfqExpire: (quoteId: string) => api.call(TRADE_RFQ_EXPIRE, { quoteId }),
    otcSettle: (quoteId: string) => api.call(TRADE_OTC_SETTLE, { quoteId }),
    optionsCatalogue: (underlying: string, signal?: AbortSignal) =>
      api.call(TRADE_OPTIONS_CATALOGUE, { underlying, limit: 500 }, { signal }),
    optionsPolicy: (signal?: AbortSignal) => callAs(api, TRADE_OPTIONS_POLICY, undefined, optionsPolicySchema, { signal }),
    paperOptionsAccount: (signal?: AbortSignal) => api.call(TRADE_OPTIONS_PAPER_ACCOUNT, undefined, { signal }),
    paperOptionsPositions: (signal?: AbortSignal) => api.call(TRADE_OPTIONS_PAPER_POSITIONS, undefined, { signal }),
    markets: (signal?: AbortSignal) => api.rest('/markets', z.array(listedMarketSchema), { query: { limit: 500 }, signal }),
    greeks: (input: GreeksInput, signal?: AbortSignal) =>
      api.rest('/greeks/what-if', greeksSchema, { method: 'POST', body: input, signal }),
    placeBatch: (orders: BatchOrder[]) => api.rest('/orders/batch', batchSchema, { method: 'POST', body: { orders } }),
    orderByClientId: (clientOrderId: string, symbol: string) =>
      api.rest(
        `/orders/by-client-id/${encodeURIComponent(clientOrderId)}`,
        icebergAnswerSchema.extend({ executionOutcome: z.unknown().nullable().optional() }),
        { query: { symbol } },
      ),
    placeIceberg: (order: IcebergOrder) =>
      api.rest('/orders', icebergAnswerSchema, { method: 'POST', body: { ...order, type: 'limit', timeInForce: 'GTC' } }),
  };
}
export type RoomApi = ReturnType<typeof createRoomApi>;
