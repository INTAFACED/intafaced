import { API_KEY_REVOKE_REASON_MAX, type ApiKeyList, type ApiKeyRevokeOutput } from '@intafaced/contracts/api-keys';
import { IDENTITY_DEVELOPER_KEYS_LIST, IDENTITY_DEVELOPER_KEYS_REVOKE } from '@intafaced/contracts/identity-developer-keys-procedures';

import type { ApiClient, ApiResult } from '../../shared/api';

const LIST_LIMIT = 200;

export function readDeveloperKeys(api: ApiClient, signal: AbortSignal): Promise<ApiResult<ApiKeyList>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_LIST, { limit: LIST_LIMIT }, { signal });
}

export function revokeDeveloperKey(
  api: ApiClient,
  keyId: string,
  reason: string,
  signal?: AbortSignal,
): Promise<ApiResult<ApiKeyRevokeOutput>> {
  const trimmed = reason.trim();
  if ([...trimmed].length > API_KEY_REVOKE_REASON_MAX) {
    const code = 'identity.key_revoke_reason_invalid';
    return Promise.resolve({ ok: false, reason: 'error', code, message: code });
  }
  return api.call(IDENTITY_DEVELOPER_KEYS_REVOKE, { keyId, ...(trimmed ? { reason: trimmed } : {}) }, { signal });
}
