// hand-declared-ok: svc-trade's GET /api/v1/rulebook(/versions) pass svc-matching's answer through; no contracts schema
/**
 * The published trading rulebook (RC-cex-spot-08): svc-matching's owner versions, read through svc-trade's public
 * `GET /api/v1/rulebook` (the version in force, section by section) and `GET /api/v1/rulebook/versions` (every version,
 * with the sections it changed). Signed in or not. Nothing here holds or invents rule text: unpublished is an answer.
 */
import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Fetcher } from '../../../data/poll';
import { rulebookCurrentSchema, rulebookHistorySchema } from '@intafaced/contracts/customer-public-rulebook-rulebook-data';
export { rulebookCurrentSchema, rulebookHistorySchema } from '@intafaced/contracts/customer-public-rulebook-rulebook-data';

export type RulebookCurrent = z.infer<typeof rulebookCurrentSchema>;
export type RulebookHistory = z.infer<typeof rulebookHistorySchema>;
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

/** An ISO time in the page's language, in UTC so every reader sees the same moment: "6 Nov 2026, 12:00 UTC". */
export function rulebookTime(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC`;
}
