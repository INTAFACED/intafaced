import { stepUpTokenSchema } from '@intafaced/contracts/identity-account-room';
import type { ApiClient, ApiResult } from '../../shared/api';
import { requestPasskeyAssertion, type PasskeyAssertion } from '../session';
import { callAs } from '../../shared/api';
import { signWithdrawToken } from '../../shared/step-up-device';
import { IDENTITY_AUTH_STEP_UP } from '@intafaced/contracts/identity-auth-procedures';

export type WithdrawStepUpMethod = { code: string } | { passkey: true };
export type WithdrawToken = { accessToken: string; expiresAt: string };

const CODE = /^(\d{6}|[0-9A-Fa-f]{5}-[0-9A-Fa-f]{5})$/;
export const isStepUpCode = (value: string) => CODE.test(value.trim());

export async function mintWithdrawToken(
  api: ApiClient,
  method: WithdrawStepUpMethod,
  signal?: AbortSignal,
): Promise<ApiResult<WithdrawToken>> {
  let proof: { totpCode: string } | { webauthn: PasskeyAssertion };
  if ('code' in method) {
    const code = method.code.trim();
    if (!CODE.test(code)) return { ok: false, reason: 'invalid_response', message: 'stepUp.code_malformed', code: 'stepUp.code_malformed' };
    proof = { totpCode: code };
  } else {
    const assertion = await requestPasskeyAssertion(api, signal);
    if (!assertion.ok) return assertion;
    proof = { webauthn: assertion.data };
  }
  const deviceApproval = await signWithdrawToken(api, signal);
  const result = await callAs(api, IDENTITY_AUTH_STEP_UP, deviceApproval ? { ...proof, deviceApproval } : proof, stepUpTokenSchema, {
    signal,
    keepSessionFor: ['auth.mfa_invalid', 'auth.webauthn_invalid', 'auth.mfa_not_enrolled', 'auth.webauthn_not_enrolled'],
  });
  if (!result.ok) return result;
  if (!result.data.scopes.includes('trade:withdraw'))
    return { ok: false, reason: 'invalid_response', message: 'stepUp.scope_missing', code: 'stepUp.scope_missing' };
  return { ok: true, data: { accessToken: result.data.accessToken, expiresAt: result.data.expiresAt } };
}
