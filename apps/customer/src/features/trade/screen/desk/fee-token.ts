import { feeTokenTermsSchema, publishedFeeTokenSchema } from '@intafaced/contracts/trade-desk-reads';
import type { z } from 'zod';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import type { Fetcher } from '../../../../data/poll';
import type { Loadable } from '../../../../data/types';
import type { OrderType } from './order-math';

export type FeeTokenTerms = z.infer<typeof feeTokenTermsSchema>;
export interface FeeToken {
  readonly terms: FeeTokenTerms | null;
}

const FEE_SCHEDULE_BLANK = 'trade.fee_schedule_blank';

export const feeTokenFetcher =
  (api: ApiClient): Fetcher<FeeToken> =>
  async (signal): Promise<ApiResult<FeeToken>> => {
    const published = await api.rest('/fees/published', publishedFeeTokenSchema, { signal });
    if (!published.ok && published.code !== FEE_SCHEDULE_BLANK) return published;
    return { ok: true, data: { terms: published.ok ? (published.data.feeToken ?? null) : null } };
  };

export type FeeTokenChoice = {
  readonly reason: 'no_terms' | 'received' | 'no_price' | 'no_discount' | 'order_type' | 'signed_out';
  readonly token: string | null;
};

export function feeTokenChoice(source: Loadable<FeeToken>, receive: string, type: OrderType, signedIn: boolean): FeeTokenChoice {
  const terms = source.status === 'ready' ? source.data.terms : null;
  if (!terms) return { reason: 'no_terms', token: null };
  const token = terms.asset;
  if (receive === token) return { reason: 'received', token };
  if (terms.perUnit[receive] === undefined) return { reason: 'no_price', token };
  if (!signedIn) return { reason: 'signed_out', token };
  if (type !== 'limit' && type !== 'market') return { reason: 'order_type', token };
  return { reason: 'no_discount', token };
}
