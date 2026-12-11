import { requestSigningPolicySchema, type RequestSigningPolicy } from '@intafaced/contracts/api-keys';
import type { ApiClient, ApiResult } from '../../shared/api';
import { callAs } from '../../shared/api';
import { IDENTITY_REQUEST_SIGNING_POLICY } from '@intafaced/contracts/identity-request-signing-policy-procedures';

export function readSigningPolicy(api: Pick<ApiClient, 'call'>, signal?: AbortSignal): Promise<ApiResult<RequestSigningPolicy>> {
  return callAs(api, IDENTITY_REQUEST_SIGNING_POLICY, undefined, requestSigningPolicySchema, signal ? { signal } : {});
}
