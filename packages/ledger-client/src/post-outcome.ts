import { LedgerError } from './types.js';

export type PostOutcomeClass = 'refused' | 'unsent' | 'unknown';

const DEFINITE_CODES = [
  'ledger.insufficient_funds',
  'ledger.invalid_entry',
  'ledger.unbalanced',
  'ledger.owner_identity_space',
  'ledger.frozen',
] as const;

export type DefinitePostRefusalCode = (typeof DEFINITE_CODES)[number];

export const DEFINITE_POST_REFUSAL_CODES: ReadonlySet<string> = new Set<string>(DEFINITE_CODES);

const NEVER_SENT_CAUSE_CODES: ReadonlySet<string> = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

export const POST_ATTEMPTS_FIELD = 'ledgerPostAttempts';

export function stampPostAttempts(err: unknown, attempts: number): void {
  if (err === null || typeof err !== 'object' || attempts < 1) return;
  try {
    Object.defineProperty(err, POST_ATTEMPTS_FIELD, { value: attempts, enumerable: false, configurable: true });
  } catch {
  }
}

function attemptsOf(err: unknown): number | null {
  if (err === null || typeof err !== 'object') return null;
  const n = (err as Record<string, unknown>)[POST_ATTEMPTS_FIELD];
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : null;
}

export interface PostOutcomeOptions {
  readonly singleAttempt?: boolean;
}

export function classifyPostOutcome(err: unknown, options: PostOutcomeOptions = {}): PostOutcomeClass {
  if (err instanceof LedgerError && DEFINITE_POST_REFUSAL_CODES.has(err.code)) return 'refused';
  if (isSingleAttempt(err, options) && causeNeverSent(err)) return 'unsent';
  return 'unknown';
}

function isSingleAttempt(err: unknown, options: PostOutcomeOptions): boolean {
  return (attemptsOf(err) ?? (options.singleAttempt === true ? 1 : 0)) === 1;
}

export function provesPostNotCommitted(err: unknown, options: PostOutcomeOptions = {}): boolean {
  return classifyPostOutcome(err, options) !== 'unknown' && isSingleAttempt(err, options);
}

export function refusedWith(err: unknown, codes: readonly DefinitePostRefusalCode[], options: PostOutcomeOptions = {}): boolean {
  return err instanceof LedgerError && provesPostNotCommitted(err, options) && codes.some((code) => code === err.code);
}

function causeNeverSent(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 3; depth++) {
    if (current == null || typeof current !== 'object') return false;
    const cause = (current as { cause?: unknown }).cause;
    if (cause == null || typeof cause !== 'object') return false;
    const code = (cause as { code?: unknown }).code;
    if (typeof code === 'string' && NEVER_SENT_CAUSE_CODES.has(code)) return true;
    current = cause;
  }
  return false;
}

export const POST_IN_FLIGHT_BOUND_SECONDS = 7 * 60;
