import { router, TRPCError } from '@intafaced/contracts/trpc';
import type { AuthService } from './auth/auth-service.js';
import { MfaResetError } from './auth/mfa-reset.js';
import { SecurityStepUpError, toSecurityStepUpTrpc } from './auth/security-step-up.js';
import { toTrpcError } from './router.js';
import { userCopy } from './user-copy.js';
import {
  IDENTITY_MFA_RESET_STATUS,
  IDENTITY_MFA_RESET_CANCEL,
  IDENTITY_MFA_RESET_CONFIRM,
  IDENTITY_MFA_RESET_START,
} from '@intafaced/contracts/identity-mfa-reset-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';

function mapError(err: unknown): never {
  if (err instanceof MfaResetError) {
    const code =
      err.code === 'auth.code_invalid' || err.code === 'auth.code_expired'
        ? 'UNAUTHORIZED'
        : err.code === 'auth.too_many_attempts'
          ? 'TOO_MANY_REQUESTS'
          : 'PRECONDITION_FAILED';
    throw new TRPCError({ code, message: userCopy(err.code), cause: err });
  }
  if (err instanceof SecurityStepUpError) return toSecurityStepUpTrpc(err);
  throw toTrpcError(err);
}

function refuseDelegated(principal: { kid?: string | null | undefined; sub_account?: string | null | undefined }): void {
  if (principal.kid || principal.sub_account) throw new SecurityStepUpError('identity.delegated_refused');
}

export function createMfaResetRouter(auth: AuthService) {
  return router({
    mfaReset: router({
      start: mountRecord(
        IDENTITY_MFA_RESET_START,
        async ({ input }) => {
          try {
            return await auth.mfaResetStart(input);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      confirm: mountRecord(
        IDENTITY_MFA_RESET_CONFIRM,
        async ({ input }) => {
          try {
            return await auth.mfaResetConfirm(input);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      status: mountRecord(
        IDENTITY_MFA_RESET_STATUS,
        async ({ ctx }) => {
          try {
            return { waiting: await auth.mfaResetStatus(ctx.principal.userId) };
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      cancel: mountRecord(
        IDENTITY_MFA_RESET_CANCEL,
        async ({ ctx }) => {
          try {
            refuseDelegated(ctx.principal);
            return await auth.mfaResetCancel({ userId: ctx.principal.userId, sessionId: ctx.principal.sid });
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
    }),
  });
}
