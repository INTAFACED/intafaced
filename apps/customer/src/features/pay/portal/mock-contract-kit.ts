import type { ApiResult } from '../../../shared/api';
import type { PortalApi } from './api';

export type ContractCase = {
  method: keyof PortalApi;
  run: (portal: PortalApi) => Promise<ApiResult<unknown>>;
  mock?: { myAccess?: string; role?: string; emailInvites?: 'on' | 'off' | 'limited' };
};
export type ContractPart = { cases: ContractCase[]; notMocked: Partial<Record<keyof PortalApi, string>> };
