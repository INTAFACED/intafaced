import { useMemo } from 'react';
import type { ProcedureInput, ProcedureOutput } from '@intafaced/contracts/procedure';
import type { ApiClient, ApiResult, AppProcedure } from '../../../../shared/api';
import { useSession } from '../../../session';
import { portalRefusal, refusalText } from '../refusal';
import { developersApi } from './developers/client';

type IdentityRecord = AppProcedure & { readonly module: 'identity' };

function settingsBTools(api: ApiClient, userId: string | null) {
  const denied = () => (userId ? null : portalRefusal('signInRequired', 'unauthorized'));
  async function identityQueryRecord<R extends IdentityRecord>(
    record: R,
    input: ProcedureInput<R>,
    signal?: AbortSignal,
  ): Promise<ApiResult<ProcedureOutput<R>>> {
    return denied() ?? api.call(record, input, { signal });
  }
  async function identityMutateRecord<R extends IdentityRecord>(
    record: R,
    input: ProcedureInput<R>,
  ): Promise<ApiResult<ProcedureOutput<R>>> {
    const no = denied();
    if (no) return no;
    const result = await api.call(record, input);
    return result.ok ? result : { ...result, message: refusalText(result) };
  }
  return { identityQueryRecord, identityMutateRecord };
}
export type SettingsBTools = ReturnType<typeof settingsBTools>;

export function settingsBApi(api: ApiClient, userId: string | null) {
  return developersApi(settingsBTools(api, userId));
}
export type SettingsBApi = ReturnType<typeof settingsBApi>;

export function useSettingsBApi(): SettingsBApi {
  const { api, userId } = useSession();
  return useMemo(() => settingsBApi(api, userId), [api, userId]);
}
