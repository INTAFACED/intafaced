import { HANDLE_LOOKUP_RATE_LIMITED, IDENTITY_ME, IDENTITY_USERS_RESOLVE_HANDLE } from '@intafaced/contracts/identity-handles';
import type { ApiClient, ApiResult } from '../shared/api';

export const handleNamed = (reply: object): boolean => !('handle' in reply) || reply.handle !== '';

const HANDLE_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;

export type MeOutcome =
  { kind: 'ok'; userId: string; handle: string; emailVerified?: boolean } | { kind: 'unavailable' } | { kind: 'failed' };

export type ResolveOutcome =
  | { kind: 'found'; userId: string; handle: string; self: boolean }
  | { kind: 'notFound' }
  | { kind: 'rateLimited' }
  | { kind: 'unavailable' }
  | { kind: 'failed' };

export function cleanHandle(raw: string): string | null {
  const bare = raw.trim().replace(/^@/, '');
  return HANDLE_PATTERN.test(bare) ? bare : null;
}

function procedureMissing(result: Extract<ApiResult<unknown>, { ok: false }>): boolean {
  return result.reason === 'not_mounted' || result.reason === 'not_supported' || result.status === 404 || result.status === 501;
}

export async function fetchMe(api: ApiClient, signal?: AbortSignal): Promise<MeOutcome> {
  const result = await api.call(IDENTITY_ME, undefined, { signal, accept: handleNamed });
  if (result.ok) {
    return {
      kind: 'ok',
      userId: result.data.userId,
      handle: result.data.handle,
      ...(result.data.emailVerified === undefined ? {} : { emailVerified: result.data.emailVerified }),
    };
  }
  return procedureMissing(result) ? { kind: 'unavailable' } : { kind: 'failed' };
}

export async function resolveHandle(api: ApiClient, handle: string, signal?: AbortSignal): Promise<ResolveOutcome> {
  const clean = cleanHandle(handle);
  if (clean === null) return { kind: 'notFound' };
  const result = await api.call(IDENTITY_USERS_RESOLVE_HANDLE, { handle: clean }, { signal, accept: handleNamed });
  if (!result.ok) {
    if (result.status === 429 || result.code === HANDLE_LOOKUP_RATE_LIMITED) return { kind: 'rateLimited' };
    return procedureMissing(result) ? { kind: 'unavailable' } : { kind: 'failed' };
  }
  if (!result.data.found) return { kind: 'notFound' };
  if (result.data.handle.toLowerCase() !== clean.toLowerCase()) return { kind: 'failed' };
  return { kind: 'found', userId: result.data.userId, handle: result.data.handle, self: result.data.self };
}
