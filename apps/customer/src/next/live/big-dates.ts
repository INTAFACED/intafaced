/** When rate decisions, inflation and jobs are published. Our service reads the publishers for everybody; asked only while something shows it. */
import { BIG_DATES_SOURCE_UNSET, TRADE_BIG_DATES } from '@intafaced/contracts/trade-big-dates-procedures';
import type { ApiResult } from '../../shared/api';
import type { Live } from '../plug';
import type { BigDates } from '../plug/big-dates';
import { answered, api, read } from './services';
import { live } from './store';

const source = read(
  'next-big-dates',
  async (signal): Promise<ApiResult<{ readonly asOf: string; readonly value: BigDates | null }>> => {
    const answer = await api.read().call(TRADE_BIG_DATES, undefined, { signal });
    if (!answer.ok)
      return answer.code === BIG_DATES_SOURCE_UNSET ? { ok: true, data: { asOf: new Date().toISOString(), value: null } } : answer;
    const { asOf, dates, sources } = answer.data;
    return {
      ok: true,
      data: {
        asOf,
        value: {
          dates: dates.map((one) => ({ ...one, at: Date.parse(one.at), was: one.was === null ? null : Date.parse(one.was) })),
          sources: sources.map((one) => ({ ...one, readAt: Date.parse(one.readAt), until: Date.parse(one.until) })),
        },
      },
    };
  },
  30 * 60_000,
  undefined,
  60_000,
);
export const bigDates: Live<BigDates | null> = live(
  () => '',
  (get) => answered(get(source), 'Big dates can’t be read right now.'),
);
