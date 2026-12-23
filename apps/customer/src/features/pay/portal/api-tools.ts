import type { ProcedureInput, ProcedureOutput } from '@intafaced/contracts/procedure';
import type { ApiClient, ApiResult, AppProcedure } from '../../../shared/api';
import { portalRefusal } from './refusal';

type PayRecord = AppProcedure & { readonly module: 'pay' };

export function portalTools(api: ApiClient, userId: string | null) {
  const signedIn = () => (userId ? null : portalRefusal('signInRequired', 'unauthorized'));
  async function queryRecord<R extends PayRecord>(
    record: R,
    input: ProcedureInput<R>,
    signal?: AbortSignal,
  ): Promise<ApiResult<ProcedureOutput<R>>> {
    return signedIn() ?? api.call(record, input, { signal });
  }
  return { queryRecord };
}
export type PortalTools = ReturnType<typeof portalTools>;
