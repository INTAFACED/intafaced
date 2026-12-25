import { IDENTITY_ME } from '@intafaced/contracts/identity-handles';
import type { ApiClient, ApiResult } from '../shared/api';

export const handleNamed = (reply: object): boolean => !('handle' in reply) || reply.handle !== '';

export type MeOutcome =
  { kind: 'ok'; userId: string; handle: string; emailVerified?: boolean } | { kind: 'unavailable' } | { kind: 'failed' };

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
