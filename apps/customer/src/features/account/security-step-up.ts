// hand-declared-ok: the step-up begin and complete answers are declared in svc-identity, not in packages/contracts yet
import type { ApiClient, ApiResult } from '../../shared/api';
import { signAssertion } from '../session';
import type { SamePersonActionType } from '@intafaced/contracts/action-approval';
import { callAs } from '../../shared/api';
import { IDENTITY_STEP_UP_BEGIN, IDENTITY_STEP_UP_COMPLETE } from '@intafaced/contracts/identity-step-up-procedures';
import { begun, approved } from '@intafaced/contracts/customer-account-security-step-up';

// `target` is left out for a door that names none (the anti-phishing code is never sent as a target).
// `amount` is sent for a door that binds one (a send's amount), exactly as the fields carry it.
export type StepUpBegin = {
  scope: SamePersonActionType;
  purpose: string;
  target?: string;
  amount?: string;
  fields: Record<string, string>;
};
export type StepUpMethod = { totpCode: string } | { passkey: true };

/**
 * Confirms one security change with a fresh factor and returns the single-use approval id to send with it. The request
 * names the same scope, target and fields the service re-hashes when the change arrives. A 6-digit code or a passkey
 * (when the account has one) answers; a wrong code never ends the session.
 */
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
