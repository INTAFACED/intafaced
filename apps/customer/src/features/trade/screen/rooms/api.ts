import { z } from 'zod';
import { decimalSchema } from '../../../../shared/money';
import { deskStatusSchema, optionsPolicySchema, greeksSchema, icebergAnswerSchema } from '@intafaced/contracts/trade-rooms';
import type { ApiClient } from '../../../../shared/api';
import { otcFillSchema, otcQuoteSchema } from '../../tool-api';
import { listingSchema } from '../../trade-api';
import {
  TRADE_OTC_SETTLE,
  TRADE_OTC_CONVERT_BOUNDS,
  TRADE_OTC_CONVERT_QUOTE,
  TRADE_OTC_DESK_STATUS,
} from '@intafaced/contracts/trade-otc-procedures';
import { TRADE_RFQ_GET, TRADE_RFQ_ACCEPT } from '@intafaced/contracts/trade-rfq-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';
import { callAs } from '../../../../shared/api';
import {
  TRADE_OPTIONS_CATALOGUE,
  TRADE_OPTIONS_PAPER_ACCOUNT,
  TRADE_OPTIONS_PAPER_POSITIONS,
  TRADE_OPTIONS_POLICY,
} from '@intafaced/contracts/trade-options-procedures';

export type { DeskStatus, ConvertBounds, OptionsPolicy } from '@intafaced/contracts/trade-rooms';

export type OptionQuote = ProcedureOutput<typeof TRADE_OPTIONS_CATALOGUE>['rows'][number];
export type PaperOptionsAccount = ProcedureOutput<typeof TRADE_OPTIONS_PAPER_ACCOUNT>;
export type PaperOptionPosition = ProcedureOutput<typeof TRADE_OPTIONS_PAPER_POSITIONS>[number];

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
    deskStatus: (signal?: AbortSignal) => callAs(api, TRADE_OTC_DESK_STATUS, undefined, deskStatusSchema, { signal }),
    otcConvertBounds: (signal?: AbortSignal) => api.call(TRADE_OTC_CONVERT_BOUNDS, undefined, { signal }),
    otcConvertQuote: (input: { flow: 'convert'; side: 'buy' | 'sell'; baseAsset: string; quoteAsset: string; qty: string }) =>
      api.call(TRADE_OTC_CONVERT_QUOTE, input),
    rfqGet: (quoteId: string, signal?: AbortSignal) => api.call(TRADE_RFQ_GET, { quoteId }, { signal }),
    rfqAccept: (quoteId: string, assertedPrice: string) => api.call(TRADE_RFQ_ACCEPT, { quoteId, assertedPrice }),
    otcSettle: (quoteId: string) => api.call(TRADE_OTC_SETTLE, { quoteId }),
    optionsCatalogue: (underlying: string, signal?: AbortSignal) =>
      api.call(TRADE_OPTIONS_CATALOGUE, { underlying, limit: 500 }, { signal }),
    optionsPolicy: (signal?: AbortSignal) => callAs(api, TRADE_OPTIONS_POLICY, undefined, optionsPolicySchema, { signal }),
    paperOptionsAccount: (signal?: AbortSignal) => api.call(TRADE_OPTIONS_PAPER_ACCOUNT, undefined, { signal }),
    paperOptionsPositions: (signal?: AbortSignal) => api.call(TRADE_OPTIONS_PAPER_POSITIONS, undefined, { signal }),
    markets: (signal?: AbortSignal) => api.rest('/markets', z.array(listedMarketSchema), { query: { limit: 500 }, signal }),
    greeks: (input: GreeksInput, signal?: AbortSignal) =>
      api.rest('/greeks/what-if', greeksSchema, { method: 'POST', body: input, signal }),
    orderByClientId: (clientOrderId: string, symbol: string) =>
      api.rest(
        `/orders/by-client-id/${encodeURIComponent(clientOrderId)}`,
        icebergAnswerSchema.extend({ executionOutcome: z.unknown().nullable().optional() }),
        { query: { symbol } },
      ),
  };
}
export type RoomApi = ReturnType<typeof createRoomApi>;
