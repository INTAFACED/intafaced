import { z } from 'zod';
import { positionSchema } from '@intafaced/exchange-contract/schemas';
import { copyFollowSchema, copyActionSchema, adlDisclosureSchema } from '@intafaced/contracts/trade-tools';
import type { ApiClient } from '../../shared/api';
import {
  TRADE_CONVERT_PAIRS,
  TRADE_CONVERT_LIMITS,
  TRADE_CONVERT_LIMIT_PLACE,
  TRADE_CONVERT_LIMIT_CANCEL,
  TRADE_CONVERT_ROUTE,
  TRADE_CONVERT_LIST,
  TRADE_CONVERT_QUOTE,
  TRADE_CONVERT_ACCEPT,
} from '@intafaced/contracts/trade-convert-procedures';
import {
  TRADE_ALGO_PROGRESS,
  TRADE_ALGO_GET,
  TRADE_ALGO_PAUSE,
  TRADE_ALGO_RESUME,
  TRADE_ALGO_CANCEL,
} from '@intafaced/contracts/trade-algo-procedures';
import { TRADE_OTC_MAKERS_LIST, TRADE_OTC_SETTLE } from '@intafaced/contracts/trade-otc-procedures';
import { callAs } from '../../shared/api';
import {
  TRADE_COPY_LIST_MY_FOLLOWS,
  TRADE_COPY_PAUSE,
  TRADE_COPY_STOP,
  TRADE_COPY_DETACH,
  TRADE_COPY_RESUME,
} from '@intafaced/contracts/trade-copy-records';

export * from '@intafaced/contracts/trade-tools';

export type ConvertQuoteInput =
  { symbol: string; side: 'buy' | 'sell'; qty: string; quoteQty?: never } | { symbol: string; side: 'buy'; quoteQty: string; qty?: never };

export function createToolApi(api: ApiClient) {
  return {
    convertPairs: (signal?: AbortSignal) => api.call(TRADE_CONVERT_PAIRS, undefined, { signal }),
    convertLimits: (signal?: AbortSignal) => api.call(TRADE_CONVERT_LIMITS, undefined, { signal }),
    convertLimitPlace: (input: { symbol: string; side: 'buy' | 'sell'; amount: string; targetRate: string; clientLimitId: string }) =>
      api.call(TRADE_CONVERT_LIMIT_PLACE, input),
    convertLimitCancel: (id: string) => api.call(TRADE_CONVERT_LIMIT_CANCEL, { id }),
    convertRoute: (input: { from: string; to: string }, signal?: AbortSignal) => api.call(TRADE_CONVERT_ROUTE, input, { signal }),
    convertQuote: (input: ConvertQuoteInput) => api.call(TRADE_CONVERT_QUOTE, input),
    convertList: (input: { from: string; to: string; limit: number; cursor?: string }, signal?: AbortSignal) =>
      api.call(TRADE_CONVERT_LIST, input, { signal }),
    convertAccept: (quoteId: string, clientConvertId: string) => api.call(TRADE_CONVERT_ACCEPT, { quoteId, clientConvertId }),
    algoGet: (algoId: string, signal?: AbortSignal) => api.call(TRADE_ALGO_GET, { algoId }, { signal }),
    algoProgress: (algoId: string, signal?: AbortSignal) => api.call(TRADE_ALGO_PROGRESS, { algoId }, { signal }),
    algoAction: (action: 'pause' | 'resume' | 'cancel', algoId: string) =>
      action === 'pause'
        ? api.call(TRADE_ALGO_PAUSE, { algoId })
        : action === 'resume'
          ? api.call(TRADE_ALGO_RESUME, { algoId })
          : api.call(TRADE_ALGO_CANCEL, { algoId }),
    copyFollows: (signal?: AbortSignal) => callAs(api, TRADE_COPY_LIST_MY_FOLLOWS, { limit: 100 }, z.array(copyFollowSchema), { signal }),
    copyAction: (action: 'pause' | 'stop' | 'detach' | 'resume', followId: string) =>
      action === 'pause'
        ? callAs(api, TRADE_COPY_PAUSE, { followId }, copyActionSchema)
        : action === 'stop'
          ? callAs(api, TRADE_COPY_STOP, { followId }, copyActionSchema)
          : action === 'detach'
            ? callAs(api, TRADE_COPY_DETACH, { followId }, copyActionSchema)
            : callAs(api, TRADE_COPY_RESUME, { followId }, copyActionSchema),
    otcMakers: (signal?: AbortSignal) => api.call(TRADE_OTC_MAKERS_LIST, undefined, { signal }),
    otcSettle: (quoteId: string) => api.call(TRADE_OTC_SETTLE, { quoteId }),
    position: (id: string) => api.rest(`/positions/${encodeURIComponent(id)}`, positionSchema),
    disclosure: (signal?: AbortSignal) => api.rest('/futures/adl-disclosure', adlDisclosureSchema, { signal }),
  };
}
export type ToolApi = ReturnType<typeof createToolApi>;
