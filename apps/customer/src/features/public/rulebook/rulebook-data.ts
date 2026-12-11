import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Fetcher } from '../../../data/poll';
import { rulebookCurrentSchema, rulebookHistorySchema } from '@intafaced/contracts/customer-public-rulebook-rulebook-data';
export { rulebookCurrentSchema, rulebookHistorySchema } from '@intafaced/contracts/customer-public-rulebook-rulebook-data';
import { localeDateTime } from '@intafaced/i18n/display';

type RulebookCurrent = z.infer<typeof rulebookCurrentSchema>;
type RulebookHistory = z.infer<typeof rulebookHistorySchema>;
export interface Rulebook {
  readonly current: RulebookCurrent;
  readonly history: RulebookHistory;
}

export const rulebookFetcher =
  (api: ApiClient): Fetcher<Rulebook> =>
  async (signal): Promise<ApiResult<Rulebook>> => {
    const [current, history] = await Promise.all([
      api.rest('/rulebook', rulebookCurrentSchema, { signal }),
      api.rest('/rulebook/versions', rulebookHistorySchema, { signal }),
    ]);
    if (!current.ok) return current;
    if (!history.ok) return history;
    return { ok: true, data: { current: current.data, history: history.data } };
  };

export function rulebookTime(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${localeDateTime(d, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }, locale)} UTC`;
}
