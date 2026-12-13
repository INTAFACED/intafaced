export const JOB_CALLER = 'svc-token' as const;

export const JOB_FORBIDDEN = 'token job is callable only as svc-token';

export type TokenJobHttpAuth =
  | { readonly ok: true; readonly service: typeof JOB_CALLER }
  | { readonly ok: false; readonly status: 401; readonly code: 'token.unauthenticated'; readonly error: string }
  | { readonly ok: false; readonly status: 403; readonly code: 'token.forbidden'; readonly error: string };

export function authorizeTokenJobHttp(service: string | null): TokenJobHttpAuth {
  if (service === null) {
    return { ok: false, status: 401, code: 'token.unauthenticated', error: 'service credentials required' };
  }
  if (service !== JOB_CALLER) {
    return { ok: false, status: 403, code: 'token.forbidden', error: JOB_FORBIDDEN };
  }
  return { ok: true, service: JOB_CALLER };
}
