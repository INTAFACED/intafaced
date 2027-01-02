/** What a group's page asks svc-trade. It reads and writes what a leader shares, and nothing here signs or moves anything. */
import {
  groupPageAnswerSchema,
  groupResultsAnswerSchema,
  groupsLedSchema,
  type GroupPage,
  type GroupPageChange,
  type GroupResults,
  type LedGroup,
} from '@intafaced/contracts/trade-group-page';
import type { ApiClient, ApiResult } from '../../../../shared/api';

export interface PageDoor {
  page(owner: string, code: string): Promise<ApiResult<{ page: GroupPage | null }>>;
  results(owner: string, code: string): Promise<ApiResult<{ shown: boolean; results: GroupResults | null }>>;
  /** The same change again changes nothing. */
  change(owner: string, code: string, version: number, change: GroupPageChange): Promise<ApiResult<{ page: GroupPage | null }>>;
  start(owner: string, name: string, ledBy: string | null): Promise<ApiResult<{ led: LedGroup[] }>>;
}
export const pageDoor = (api: () => ApiClient): PageDoor => ({
  page: (owner, code) => api().rest('/groups/page', groupPageAnswerSchema, { query: { owner, code } }),
  results: (owner, code) => api().rest('/groups/results', groupResultsAnswerSchema, { query: { owner, code } }),
  change: (owner, code, version, change) =>
    api().rest('/groups/page', groupPageAnswerSchema, { method: 'POST', body: { owner, code, version, change } }),
  start: (owner, name, ledBy) => api().rest('/groups/led', groupsLedSchema, { method: 'POST', body: { owner, name, ledBy } }),
});
