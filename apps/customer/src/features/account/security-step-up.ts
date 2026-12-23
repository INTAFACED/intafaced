import type { ApiClient, ApiResult } from '../../shared/api';
import { signAssertion } from '../session/plain';
import type { SamePersonActionType } from '@intafaced/contracts/action-approval';
import { callAs } from '../../shared/api';
import { IDENTITY_STEP_UP_BEGIN, IDENTITY_STEP_UP_COMPLETE } from '@intafaced/contracts/identity-step-up-procedures';
import { begun, approved } from '@intafaced/contracts/customer-account-security-step-up';

export type StepUpBegin = {
  scope: SamePersonActionType;
  purpose: string;
  target?: string;
  amount?: string;
  fields: Record<string, string>;
};
export type StepUpMethod = { totpCode: string } | { passkey: true };

export async function confirmWithStepUp(
  api: ApiClient,
  request: StepUpBegin,
  method: StepUpMethod,
  signal?: AbortSignal,
): Promise<ApiResult<{ stepUpApprovalId: string }>> {
  const start = await callAs(api, IDENTITY_STEP_UP_BEGIN, request, begun, { signal });
  if (!start.ok) return start;
  if ('totpCode' in method) {
    return callAs(api, IDENTITY_STEP_UP_COMPLETE, { challengeId: start.data.challengeId, totpCode: method.totpCode }, approved, {
      signal,
      keepSessionFor: ['auth.mfa_invalid'],
    });
  }
  if (!start.data.webauthn) {
    return { ok: false, reason: 'not_supported', message: 'stepUp.no_passkey', code: 'stepUp.no_passkey' };
  }
  const assertion = await signAssertion(start.data.webauthn, signal);
  if (!assertion.ok) return assertion;
  return callAs(api, IDENTITY_STEP_UP_COMPLETE, { challengeId: start.data.challengeId, webauthn: assertion.data }, approved, {
    signal,
    keepSessionFor: ['auth.webauthn_invalid'],
  });
}
