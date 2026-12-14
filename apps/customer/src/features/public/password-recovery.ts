import type { z } from 'zod';
import type { ApiResult } from '../../shared/api';
import { passwordProblem, type PasswordIssue, type PasswordProblem } from '../../shared/password';
import type { completedSchema, limitsSchema } from '@intafaced/contracts/customer-public-password-recovery';

export const RECOVERY_STEPS = ['request', 'code', 'password'] as const;
export type RecoveryStep = (typeof RECOVERY_STEPS)[number] | 'done';

export type ResetLimits = z.infer<typeof limitsSchema>;
export type ResetDone = z.infer<typeof completedSchema>;

export function windowWords(seconds: number): string {
  if (seconds === 3_600) return 'an hour';
  if (seconds % 3_600 === 0) return `${seconds / 3_600} hours`;
  if (seconds === 60) return 'a minute';
  if (seconds % 60 === 0) return `${seconds / 60} minutes`;
  return `${seconds} seconds`;
}

export function maskedEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return at <= 0 ? '***' : `${email.slice(0, 1)}***@${email.slice(at + 1)}`;
}

export type StepState = 'current' | 'upcoming' | 'done';

export function stepState(step: (typeof RECOVERY_STEPS)[number], current: RecoveryStep): StepState {
  if (current === 'done') return 'done';
  const at = RECOVERY_STEPS.indexOf(current);
  const index = RECOVERY_STEPS.indexOf(step);
  return index < at ? 'done' : index === at ? 'current' : 'upcoming';
}

export type RecoveryProblem = PasswordProblem | PasswordIssue | 'invalidEmail' | 'codeMissing' | 'mailOff' | 'resetLimit';
export interface RecoveryState {
  step: RecoveryStep;
  email: string;
  code: string;
  busy: boolean;
  sentAgain: boolean;
  fromLink: boolean;
  deadLink: boolean;
  locked: { until: string | null; seconds: number | null } | null;
  done: ResetDone | null;
  problem: RecoveryProblem | null;
}
const initialRecovery: RecoveryState = {
  step: 'request',
  email: '',
  code: '',
  busy: false,
  sentAgain: false,
  fromLink: false,
  deadLink: false,
  locked: null,
  done: null,
  problem: null,
};
export const recoveryFrom = (linkCode: string | undefined): RecoveryState =>
  linkCode ? { ...initialRecovery, step: 'password', code: linkCode, fromLink: true } : initialRecovery;

export type RecoveryEvent =
  | { type: 'askCode'; email: string }
  | { type: 'codeAnswered'; result: ApiResult<unknown> }
  | { type: 'codeEntered'; code: string }
  | { type: 'reset'; issue: PasswordIssue | null }
  | { type: 'resetAnswered'; result: ApiResult<ResetDone>; now: number }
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
  if (state.busy !== (event.type === 'codeAnswered' || event.type === 'resetAnswered')) return state;
  switch (event.type) {
    case 'askCode': {
      if (state.step !== 'request' && state.step !== 'code') return state;
      const email = event.email.trim();
      if (!validEmail(email)) return { ...state, email, problem: 'invalidEmail' };
      return { ...state, email, busy: true, problem: null };
    }
    case 'codeAnswered': {
      const problem = requestProblem(event.result);
      if (problem !== null) return { ...state, busy: false, problem };
      return { ...state, step: 'code', code: '', busy: false, sentAgain: state.step === 'code', problem: null };
    }
    case 'codeEntered': {
      if (state.step !== 'code' || state.locked) return state;
      const code = event.code.trim();
      return code ? { ...state, step: 'password', code, problem: null } : { ...state, problem: 'codeMissing' };
    }
    case 'reset': {
      if (state.step !== 'password') return state;
      return event.issue ? { ...state, problem: event.issue } : { ...state, busy: true, problem: null };
    }
    case 'resetAnswered': {
      const { result } = event;
      if (result.ok) return { ...state, step: 'done', code: '', busy: false, done: result.data, problem: null };
      if (result.code === 'auth.too_many_attempts') {
        const seconds = result.retryAfterSeconds || null;
        const until = seconds === null ? null : new Date(event.now + seconds * 1_000).toISOString();
        return { ...state, step: 'code', code: '', busy: false, locked: { until, seconds }, problem: null };
      }
      const problem = passwordProblem(result);
      if (problem !== 'badCode') return { ...state, busy: false, problem };
      if (state.fromLink) return { ...initialRecovery, deadLink: true };
      return { ...state, step: 'code', code: '', busy: false, problem };
    }
    case 'restart':
      return { ...initialRecovery, email: state.email };
  }
}
