import type { Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { TRPCError } from '@intafaced/contracts/trpc';
import { AuthError, type ApiKeyActionScope, type PayStepUpFactorProof } from './auth-service.js';
import { userCopy } from '../user-copy.js';
import { inTransaction } from './api-key-request-sign.js';
import { optionalFactorProof } from '@intafaced/contracts/identity-call-schemas';

export interface ApiKeyFactorGate {
  withApiKeyAction<T>(
    input: {
      userId: string;
      sessionId: string;
      proof?: PayStepUpFactorProof | undefined;
      action: string;
      keyId?: string | undefined;
      scopes?: readonly string[] | undefined;
    },
    run: (scope: ApiKeyActionScope) => Promise<T>,
  ): Promise<T>;
}

type Caller = {
  readonly userId: string;
  readonly sid: string;
  readonly kid?: string | undefined;
  readonly sub_account?: string | undefined;
};

const isKeyCapRefusal = (err: unknown) =>
  err instanceof AuthError && (err.code === 'identity.key_cap_unset' || err.code === 'identity.key_cap_reached');

function toGateError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof AuthError) {
    const message = userCopy(err.code);
    switch (err.code) {
      case 'auth.step_up_required':
      case 'auth.step_up_expired':
      case 'identity.key_cap_unset':
      case 'identity.key_cap_reached':
        return new TRPCError({ code: 'PRECONDITION_FAILED', message: `${message} [${err.code}]`, cause: err });
      case 'auth.mfa_invalid':
      case 'auth.webauthn_invalid':
      case 'auth.session_invalid':
        return new TRPCError({ code: 'UNAUTHORIZED', message, cause: err });
      case 'auth.too_many_attempts':
        return new TRPCError({ code: 'TOO_MANY_REQUESTS', message, cause: err });
      default:
        return new TRPCError({ code: 'FORBIDDEN', message, cause: err });
    }
  }
  throw err;
}

export async function guardedApiKeyAction<T>(
  gate: ApiKeyFactorGate,
  caller: Caller,
  proof: PayStepUpFactorProof | undefined,
  action: { action: string; keyId?: string; scopes?: readonly string[] },
  run: (scope: ApiKeyActionScope) => Promise<T>,
): Promise<T> {
  if (caller.kid || caller.sub_account) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'API keys and sub-accounts cannot create or change keys' });
  }
  let failure: { error: unknown } | undefined;
  try {
    return await gate.withApiKeyAction({ userId: caller.userId, sessionId: caller.sid, proof, ...action }, async (scope) => {
      try {
        return await run(scope);
      } catch (error) {
        failure = { error };
        throw error;
      }
    });
  } catch (err) {
    if (failure) throw isKeyCapRefusal(failure.error) ? toGateError(failure.error) : failure.error;
    throw toGateError(err);
  }
}

function narrowsAllowlist(current: readonly string[], next: readonly string[], norm: (v: string) => string = (v) => v): boolean {
  if (next.length === 0) return false;
  if (current.length === 0) return true;
  const allowed = new Set(current.map(norm));
  return next.every((entry) => allowed.has(norm(entry)));
}

export async function narrowOrGuardedChange<L, T>(args: {
  sql: Sql;
  gate: ApiKeyFactorGate;
  caller: Caller;
  proof: PayStepUpFactorProof | undefined;
  action: { action: string; keyId: string };
  readLocked: (tx: Queryable) => Promise<L>;
  narrows: (locked: L) => boolean;
  write: (tx: Queryable) => Promise<T>;
}): Promise<T> {
  if (args.caller.kid || args.caller.sub_account) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'API keys and sub-accounts cannot create or change keys' });
  }
  const narrowed = await inTransaction(args.sql, async (tx) => {
    if (!args.narrows(await args.readLocked(tx))) return undefined;
    return { value: await args.write(tx) };
  });
  if (narrowed) return narrowed.value;
  return guardedApiKeyAction(args.gate, args.caller, args.proof, args.action, async (scope) => {
    await args.readLocked(scope.tx);
    return args.write(scope.tx);
  });
}

export async function narrowOrGuardedAllowlistChange<T>(args: {
  sql: Sql;
  gate: ApiKeyFactorGate;
  caller: Caller;
  proof: PayStepUpFactorProof | undefined;
  action: { action: string; keyId: string };
  readLocked: (tx: Queryable) => Promise<string[]>;
  nextFrom: (current: string[]) => string[];
  norm?: (v: string) => string;
  write: (tx: Queryable) => Promise<T>;
}): Promise<T> {
  const { nextFrom, norm, ...rest } = args;
  return narrowOrGuardedChange({ ...rest, narrows: (current: string[]) => narrowsAllowlist(current, nextFrom(current), norm) });
}
export { optionalFactorProof };
