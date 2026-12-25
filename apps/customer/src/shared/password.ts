import type { ApiResult } from './api';

const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_BYTES = 72;
export const MAX_INPUT_LENGTH = 200;

export type PasswordIssue = 'tooShort' | 'tooLong' | 'repeated' | 'mismatch';

export function passwordIssue(password: string, confirm: string): PasswordIssue | null {
  if (password.length < MIN_PASSWORD_LENGTH) return 'tooShort';
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) return 'tooLong';
  if (/^(.)\1+$/.test(password)) return 'repeated';
  if (password !== confirm) return 'mismatch';
  return null;
}

export type PasswordProblem =
  | 'resetOff'
  | 'notConnected'
  | 'badCode'
  | 'policy'
  | 'breached'
  | 'unchanged'
  | 'wrongCurrent'
  | 'rateLimited'
  | 'secondStep'
  | 'inviteNeeded'
  | 'inactive'
  | 'securityLocked'
  | 'signedOut'
  | 'invalidInput'
  | 'unconfirmed'
  | 'requestUnconfirmed'
  | 'unreachable'
  | 'other';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

export function passwordProblem(result: Refusal): PasswordProblem {
  switch (result.code) {
    case 'auth.reset_unwired':
      return 'resetOff';
    case 'auth.reset_proof_invalid':
      return 'badCode';
    case 'auth.password_policy':
      return 'policy';
    case 'auth.password_breached':
      return 'breached';
    case 'auth.password_unchanged':
      return 'unchanged';
    case 'auth.invalid_credentials':
      return 'wrongCurrent';
    case 'auth.too_many_attempts':
      return 'rateLimited';
    case 'auth.mfa_required':
      return 'secondStep';
    case 'auth.privileged_enrolment_requires_invite':
      return 'inviteNeeded';
    case 'auth.account_frozen':
      return 'inactive';
    case 'identity.security_locked':
      return 'securityLocked';
    case 'auth.session_invalid':
    case 'auth.session_denied':
    case 'auth.session_revoked':
      return 'signedOut';
  }
  if (result.status === 429) return 'rateLimited';
  switch (result.reason) {
    case 'unauthorized':
      return 'signedOut';
    case 'not_mounted':
    case 'not_supported':
      return 'notConnected';
    case 'uncertain':
      return 'unconfirmed';
    case 'unreachable':
      return 'unreachable';
  }
  if (result.status === 400 && (!result.code || result.code === 'BAD_REQUEST')) return 'invalidInput';
  return 'other';
}

export function singleFlight() {
  let busy = false;
  return {
    get busy() {
      return busy;
    },
    async run<T>(task: () => Promise<T>): Promise<T | undefined> {
      if (busy) return undefined;
      busy = true;
      try {
        return await task();
      } finally {
        busy = false;
      }
    },
  };
}
