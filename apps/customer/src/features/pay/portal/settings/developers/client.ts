import type { SettingsBTools } from '../b-client';
import type { ApiResult } from '../../../../../shared/api';
import { developersCopy } from './copy';
import {
  IDENTITY_API_KEYS_LIST,
  IDENTITY_API_KEYS_CREATE,
  IDENTITY_API_KEYS_REVOKE,
} from '@intafaced/contracts/identity-api-keys-procedures';

const refusedWhen = <T>(result: ApiResult<T>, notDone: (data: T) => boolean, words: () => string): ApiResult<T> =>
  result.ok && notDone(result.data) ? { ok: false, reason: 'error', code: 'portal.local', message: words() } : result;

export const developersApi = ({ identityQueryRecord, identityMutateRecord }: SettingsBTools) => ({
  keysList: (signal?: AbortSignal) => identityQueryRecord(IDENTITY_API_KEYS_LIST, { limit: 200 }, signal),
  keyCreate: (input: { name: string; scopes: string[] }) => identityMutateRecord(IDENTITY_API_KEYS_CREATE, { ...input, mode: 'sandbox' }),
  keyRevoke: async (keyId: string) =>
    refusedWhen(
      await identityMutateRecord(IDENTITY_API_KEYS_REVOKE, { keyId }),
      (d) => !d.revoked,
      () => developersCopy.t('revokeRefused'),
    ),
});
