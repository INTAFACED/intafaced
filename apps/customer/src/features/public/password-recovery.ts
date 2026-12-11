import { z } from 'zod';
import type { ApiResult } from '../../shared/api';
import { passwordProblem, type PasswordIssue, type PasswordProblem } from '../../shared/password';
import { limitsSchema } from '@intafaced/contracts/customer-public-password-recovery';

export const RECOVERY_STEPS = ['request', 'reset', 'done'] as const;
export type RecoveryStep = (typeof RECOVERY_STEPS)[number];

export type ResetLimits = z.infer<typeof limitsSchema>;

export function windowWords(seconds: number): string {
  if (seconds === 3_600) return 'an hour';
  if (seconds % 3_600 === 0) return `${seconds / 3_600} hours`;
  if (seconds === 60) return 'a minute';
  if (seconds % 60 === 0) return `${seconds / 60} minutes`;
  return `${seconds} seconds`;
}

export type StepState = 'current' | 'upcoming' | 'done';

export function stepStates(current: RecoveryStep): Record<RecoveryStep, StepState> {
  const at = RECOVERY_STEPS.indexOf(current);
  return Object.fromEntries(
    RECOVERY_STEPS.map((step, index) => [step, index < at ? 'done' : index === at ? 'current' : 'upcoming']),
  ) as Record<RecoveryStep, StepState>;
}

export type RecoveryProblem = PasswordProblem | PasswordIssue | 'invalidEmail' | 'codeMissing' | 'mailOff' | 'resetLimit';
export interface RecoveryState {
  step: RecoveryStep;
  email: string;
  busy: boolean;
  codeAsked: boolean;
  fromLink: boolean;
  problem: RecoveryProblem | null;
}
export const initialRecovery: RecoveryState = {
  step: 'request',
  email: '',
  busy: false,
  codeAsked: false,
  fromLink: false,
  problem: null,
};
export const linkRecovery: RecoveryState = { ...initialRecovery, step: 'reset', fromLink: true };

export type RecoveryEvent =
  | { type: 'askCode'; email: string }
  | { type: 'codeAnswered'; result: ApiResult<unknown> }
  | { type: 'reset'; issue: PasswordIssue | 'codeMissing' | null }
  | { type: 'resetAnswered'; result: ApiResult<unknown> }
  | { type: 'restart' };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
export function validEmail(email: string): boolean {
  return email.length <= 320 && EMAIL.test(email);
}

const ENUMERATING = new Set(['auth.not_found', 'auth.account_frozen', 'auth.email_taken', 'auth.invalid_credentials']);

export function requestProblem(result: ApiResult<unknown>): RecoveryProblem | null {
  if (result.ok || (result.code && ENUMERATING.has(result.code))) return null;
  if (result.code === 'vendor.email') return 'mailOff';
  if (result.code === 'auth.reset_limit') return 'resetLimit';
  const problem = passwordProblem(result);
  return problem === 'invalidInput' ? 'invalidEmail' : problem === 'unconfirmed' ? 'requestUnconfirmed' : problem;
}

export function recoveryReducer(state: RecoveryState, event: RecoveryEvent): RecoveryState {
  switch (event.type) {
    case 'askCode': {
      if (state.busy || state.step !== 'request') return state;
      const email = event.email.trim();
      if (!validEmail(email)) return { ...state, email, problem: 'invalidEmail' };
      return { ...state, email, busy: true, problem: null };
    }
    case 'codeAnswered': {
      if (!state.busy || state.step !== 'request') return state;
      const problem = requestProblem(event.result);
      if (problem === null) return { ...state, step: 'reset', busy: false, codeAsked: true, problem: null };
      return { ...state, busy: false, problem };
    }
    case 'reset': {
      if (state.busy || state.step !== 'reset') return state;
      if (event.issue) return { ...state, problem: event.issue };
      return { ...state, busy: true, problem: null };
    }
    case 'resetAnswered': {
      if (!state.busy || state.step !== 'reset') return state;
      if (event.result.ok) return { ...state, step: 'done', busy: false, problem: null };
      return { ...state, busy: false, problem: passwordProblem(event.result) };
    }
    case 'restart':
      if (state.busy) return state;
      return { ...initialRecovery, email: state.email };
  }
}

export function clearsCode(problem: RecoveryProblem | null): boolean {
  return problem === 'badCode';
}
