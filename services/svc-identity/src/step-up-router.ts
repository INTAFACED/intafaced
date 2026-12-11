/**
 * Customer step-up. `stepUp.begin` records the payment and returns a passkey
 * challenge (or accepts an authenticator code). `stepUp.complete` returns a
 * single-use `stepUpApprovalId`. A session access token is required. A refresh
 * token is not a session and is not a factor.
 */
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { AuthError } from './auth/auth-service.js';
import { CustomerStepUpService, StepUpError } from './auth/customer-step-up.js';
import { userCopy } from './user-copy.js';
import { IDENTITY_STEP_UP_BEGIN, IDENTITY_STEP_UP_COMPLETE } from '@intafaced/contracts/identity-step-up-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';

function factorToTrpc(err: AuthError): TRPCError {
  const message = userCopy(err.code);
  switch (err.code) {
    case 'auth.mfa_invalid':
    case 'auth.webauthn_invalid':
    case 'auth.mfa_required':
    case 'auth.session_invalid':
    case 'auth.session_reused':
      return new TRPCError({ code: 'UNAUTHORIZED', message, cause: err });
    case 'auth.too_many_attempts':
      return new TRPCError({ code: 'TOO_MANY_REQUESTS', message, cause: err });
    case 'auth.mfa_not_enrolled':
    case 'auth.webauthn_not_enrolled':
    case 'auth.account_frozen':
      return new TRPCError({ code: 'FORBIDDEN', message, cause: err });
    case 'auth.not_found':
      return new TRPCError({ code: 'NOT_FOUND', message, cause: err });
    default:
      return new TRPCError({ code: 'FORBIDDEN', message, cause: err });
  }
}

function toTrpc(err: unknown): never {
  if (err instanceof TRPCError) throw err;
  if (err instanceof StepUpError) {
    const code =
      err.code === 'step_up.not_found'
        ? 'NOT_FOUND'
        : err.code === 'step_up.expired' ||
            err.code === 'step_up.session_mismatch' ||
            err.code === 'step_up.device_signature_required' ||
            err.code === 'step_up.device_signature_invalid'
          ? 'PRECONDITION_FAILED'
          : 'BAD_REQUEST';
    throw new TRPCError({ code, message: err.message, cause: err });
  }
  if (err instanceof AuthError) throw factorToTrpc(err);
  throw err;
}

export function createStepUpRouter(stepUps: CustomerStepUpService) {
  return router({
    stepUp: router({
      /**
       * Start a confirmation for one payment. Returns a passkey challenge when
       * the account has a passkey, and `totp: true` when a six-digit code will
       * be accepted. Recovery codes are not a method. The result is not an
       * approval and not an access token.
       */
      begin: mountRecord(
        IDENTITY_STEP_UP_BEGIN,
        async ({ ctx, input }) => {
          try {
            if (ctx.principal.kid || ctx.principal.sub_account) {
              throw new TRPCError({ code: 'FORBIDDEN', message: 'API keys and sub-accounts cannot confirm a payment' });
            }
            return await stepUps.begin({ userId: ctx.principal.userId, sessionId: ctx.principal.sid }, input);
          } catch (err) {
            toTrpc(err);
          }
        },
        codedRefusal,
      ),

      /**
       * Prove the fresh factor and mint `stepUpApprovalId`. Bound to this user,
       * this session, this scope, and the amount and target from begin. The
       * consuming service spends it once. No access token is returned.
       */
      complete: mountRecord(
        IDENTITY_STEP_UP_COMPLETE,
        async ({ ctx, input }) => {
          try {
            if (ctx.principal.kid || ctx.principal.sub_account) {
              throw new TRPCError({ code: 'FORBIDDEN', message: 'API keys and sub-accounts cannot confirm a payment' });
            }
            return await stepUps.complete(
              { userId: ctx.principal.userId, sessionId: ctx.principal.sid },
              {
                challengeId: input.challengeId,
                ...(input.totpCode ? { totpCode: input.totpCode } : {}),
                ...(input.recoveryCode ? { recoveryCode: input.recoveryCode } : {}),
                ...(input.webauthn ? { webauthn: input.webauthn } : {}),
                ...(input.deviceApproval ? { deviceApproval: input.deviceApproval } : {}),
              },
            );
          } catch (err) {
            toTrpc(err);
          }
        },
        codedRefusal,
      ),
    }),
  });
}
