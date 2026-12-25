import type { z } from 'zod';
import {
  venueConvertAcceptSchema,
  venueConversionSchema,
  venueConvertHistorySchema,
  venueConvertPairsSchema,
  venueConvertQuoteSchema,
  venueConvertRouteSchema,
} from '@intafaced/contracts/trade-venue-door';
import { VENUE_CONVERT_RESOLVE_UNANSWERED } from '@intafaced/contracts/trade-venue-convert-procedures';
import type { ApiClient } from '../../shared/api';
import { preparedAnswerSchema, submitAnswerSchema, type KeptSignature } from './venue-api';
import type { DeskSigner } from './venue/session-signer';

export type ConvertPairs = z.infer<typeof venueConvertPairsSchema>;
export type ConvertPair = ConvertPairs['pairs'][number];
export type ConvertQuote = z.infer<typeof venueConvertQuoteSchema>;
export type Conversion = z.infer<typeof venueConversionSchema>;
export type CashOffer = ConvertPairs['cash'][number];

export function venueConvertApi(api: ApiClient) {
  const post = <T>(path: string, schema: z.ZodType<T>, body: unknown) =>
    api.rest(`/venue/convert${path}`, schema, { method: 'POST', body });
  return {
    pairs: (signal?: AbortSignal) => api.rest('/venue/convert/pairs', venueConvertPairsSchema, { signal }),
    route: (from: string, to: string, signal?: AbortSignal) =>
      api.rest('/venue/convert/route', venueConvertRouteSchema, {
        query: { from, to },
        signal,
      }),
    quote: (body: { owner: string; from: string; to: string; amount: string; quoteKey: string }) =>
      post('/quote', venueConvertQuoteSchema, body),
    accept: (body: { owner: string; quoteId: string; signer?: DeskSigner }) => post('/accept', venueConvertAcceptSchema, body),
    limit: (body: { owner: string; from: string; to: string; amount: string; price: string; limitKey: string; signer?: DeskSigner }) =>
      post('/limit', preparedAnswerSchema, body),
    submit: (actionKey: string, signature: KeptSignature) => post('/submit', submitAnswerSchema, { actionKey, signature }),
    resolveUnanswered: (actionKey: string) => api.call(VENUE_CONVERT_RESOLVE_UNANSWERED, { actionKey }),
    history: (owner: string, signal?: AbortSignal) =>
      api.rest('/venue/convert/history', venueConvertHistorySchema, {
        query: { owner },
        signal,
      }),
  };
}
export type VenueConvertApi = ReturnType<typeof venueConvertApi>;
