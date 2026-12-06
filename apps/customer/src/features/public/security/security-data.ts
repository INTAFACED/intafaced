/**
 * The public Security page's protections, read from svc-notify's `securityPage.read`. The service answers only
 * the protections whose live check passes now; nothing here decides or keeps one.
 */
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { NOTIFY_SECURITY_PAGE_READ, SECURITY_PAGE_REFUSALS } from '@intafaced/contracts/notify-security-page-procedures';
import type { ApiClient } from '../../../shared/api';
import type { Fetcher } from '../../../data/poll';

export type SecurityPage = ProcedureOutput<typeof NOTIFY_SECURITY_PAGE_READ>;
export type SecurityProtection = SecurityPage['protections'][number];

/** The refusal svc-notify answers while the page is off: its public text is not approved yet. */
export const SECURITY_PAGE_OFF = SECURITY_PAGE_REFUSALS.off;

export function securityPageFetcher(api: ApiClient): Fetcher<SecurityPage> {
  return (signal) => api.call(NOTIFY_SECURITY_PAGE_READ, undefined, { signal });
}
