import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { NOTIFY_SECURITY_PAGE_READ, SECURITY_PAGE_REFUSALS } from '@intafaced/contracts/notify-security-page-procedures';
import type { ApiClient } from '../../../shared/api';
import type { Fetcher } from '../../../data/poll';

export type SecurityPage = ProcedureOutput<typeof NOTIFY_SECURITY_PAGE_READ>;

export const SECURITY_PAGE_OFF = SECURITY_PAGE_REFUSALS.off;

export function securityPageFetcher(api: ApiClient): Fetcher<SecurityPage> {
  return (signal) => api.call(NOTIFY_SECURITY_PAGE_READ, undefined, { signal });
}
