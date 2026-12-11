import type { ApiResult } from './deps';
import { payCopy } from './copy';

export type StepUpHow = 'code' | 'passkey';

export function stepUpAgain(code: string | undefined): boolean {
  return code === 'bank.step_up_required' || code === 'bank.step_up_used';
}

export function stepUpProblem(result: Extract<ApiResult<unknown>, { ok: false }>): string {
  switch (result.code) {
    case 'auth.mfa_invalid':
      return payCopy.t('Code refused');
    case 'auth.mfa_not_enrolled':
      return payCopy.t('No second factor');
    case 'stepUp.no_passkey':
    case 'auth.webauthn_not_enrolled':
      return payCopy.t('No passkey');
    case 'auth.webauthn_invalid':
      return payCopy.t('Passkey failed');
  }
  if (result.status === 429) return payCopy.t('Too many tries');
  if (result.status === 403) return payCopy.t('Cannot confirm here');
  return payCopy.t('Confirm failed');
}
