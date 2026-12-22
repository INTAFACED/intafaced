import { feeTokenTermsSchema, publishedFeeTokenSchema } from '@intafaced/contracts/trade-desk-reads';
import type { z } from 'zod';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import type { Fetcher } from '../../../../data/poll';
import type { Loadable } from '../../../../data/types';
import type { OrderType } from './order-math';

type FeeTokenTerms = z.infer<typeof feeTokenTermsSchema>;
export interface FeeToken {
  readonly terms: FeeTokenTerms | null;
  readonly access: { readonly staked: string; readonly discountBps: number } | null;
  readonly accessRefused: string | null;
  readonly ladder: ReadonlyArray<{ readonly minStake: string; readonly discountBps: number }> | null;
}

const FEE_SCHEDULE_BLANK = 'trade.fee_schedule_blank';

export const feeTokenFetcher =
  (api: ApiClient): Fetcher<FeeToken> =>
  async (signal): Promise<ApiResult<FeeToken>> => {
    const published = await api.rest('/fees/published', publishedFeeTokenSchema, { signal });
    if (!published.ok && published.code !== FEE_SCHEDULE_BLANK) return published;
    return {
      ok: true,
      data: { terms: published.ok ? (published.data.feeToken ?? null) : null, access: null, accessRefused: null, ladder: null },
    };
  };

export type FeeTokenChoice =
  | {
      readonly kind: 'offered';
      readonly token: string;
      readonly discountBps: number;
      readonly staked: string;
      readonly ladder: FeeToken['ladder'];
    }
  | {
      readonly kind: 'not_offered';
      readonly reason: 'no_terms' | 'received' | 'no_price' | 'no_discount' | 'order_type' | 'signed_out';
      readonly token: string | null;
    };

export function feeTokenChoice(source: Loadable<FeeToken>, receive: string, type: OrderType, signedIn: boolean): FeeTokenChoice {
  const data = source.status === 'ready' ? source.data : null;
  const terms = data?.terms ?? null;
  if (!terms) return { kind: 'not_offered', reason: 'no_terms', token: null };
  const token = terms.asset;
  if (receive === token) return { kind: 'not_offered', reason: 'received', token };
  if (terms.perUnit[receive] === undefined) return { kind: 'not_offered', reason: 'no_price', token };
  if (!signedIn) return { kind: 'not_offered', reason: 'signed_out', token };
  if (type !== 'limit' && type !== 'market') return { kind: 'not_offered', reason: 'order_type', token };
  if (!data?.access) return { kind: 'not_offered', reason: 'no_discount', token };
  return { kind: 'offered', token, discountBps: data.access.discountBps, staked: data.access.staked, ladder: data.ladder };
}
