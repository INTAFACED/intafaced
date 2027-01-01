import { router, TRPCError } from '@intafaced/contracts/trpc';
import { AuthError } from './auth/auth-service.js';
import { factorGateTrpcError } from './auth/factor-gate.js';
import { SecurityStepUpError, type SecurityStepUp } from './auth/security-step-up.js';
import { TotpLifecycleError, type TotpLifecycle } from './auth/totp-lifecycle.js';
import { userCopy } from './user-copy.js';
import {
  IDENTITY_TOTP_MANAGE_STATUS,
  IDENTITY_TOTP_MANAGE_REPLACE_START,
  IDENTITY_TOTP_MANAGE_DISABLE,
  IDENTITY_TOTP_MANAGE_NEW_CODES,
  IDENTITY_TOTP_MANAGE_RENAME,
  IDENTITY_TOTP_MANAGE_REPLACE_CONFIRM,
} from '@intafaced/contracts/identity-totp-manage-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';

function mapError(err: unknown): never {
  if (err instanceof TotpLifecycleError) {
    const trpc = err.code === 'auth.not_found' ? 'NOT_FOUND' : err.code === 'identity.totp_label_invalid' ? 'BAD_REQUEST' : 'FORBIDDEN';
    throw new TRPCError({ code: trpc, message: userCopy(err.code), cause: err });
  }
  const refused = factorGateTrpcError(err);
  if (refused) throw refused;
  if (err instanceof AuthError) {
    const trpc =
      err.code === 'auth.mfa_invalid' ? 'UNAUTHORIZED' : err.code === 'auth.too_many_attempts' ? 'TOO_MANY_REQUESTS' : 'FORBIDDEN';
    throw new TRPCError({ code: trpc, message: userCopy(err.code), cause: err });
  }
  throw err;
}

export function createTotpLifecycleRouter(lifecycle: TotpLifecycle, stepUp: SecurityStepUp) {
  return router({
    totpManage: router({
      status: mountRecord(
        IDENTITY_TOTP_MANAGE_STATUS,
        async ({ ctx }) => {
          try {
            return await lifecycle.status(ctx.principal.userId);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      rename: mountRecord(
        IDENTITY_TOTP_MANAGE_RENAME,
        async ({ ctx, input }) => {
          try {
            return await lifecycle.rename(ctx.principal.userId, input.label);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      disable: mountRecord(
        IDENTITY_TOTP_MANAGE_DISABLE,
        async ({ ctx, input }) => {
          try {
            if (!(await lifecycle.isEnabled(ctx.principal.userId))) return { disabled: true as const, recoveryCodeSpent: false };
            await stepUp.require(
              ctx.principal,
              'identity.step_up.totp_disable',
              { clientRequestId: input.clientRequestId },
              input.stepUpApprovalId,
            );
            return await lifecycle.disable(ctx.principal.userId, input.code);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      newRecoveryCodes: mountRecord(
        IDENTITY_TOTP_MANAGE_NEW_CODES,
        async ({ ctx, input }) => {
          try {
            await stepUp.require(
              ctx.principal,
              'identity.step_up.recovery_codes_regenerate',
              { clientRequestId: input.clientRequestId },
              input.stepUpApprovalId,
            );
            return await lifecycle.renewRecoveryCodes(ctx.principal.userId);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      replaceStart: mountRecord(
        IDENTITY_TOTP_MANAGE_REPLACE_START,
        async ({ ctx, input }) => {
          try {
            if (!ctx.principal.mfa) {
              if (!input) throw new SecurityStepUpError('identity.step_up_required');
              await stepUp.assertHeld(
                ctx.principal,
                'identity.step_up.totp_replace',
                { clientRequestId: input.clientRequestId },
                input.stepUpApprovalId,
              );
            }
            return await lifecycle.replaceStart(ctx.principal.userId);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      replaceConfirm: mountRecord(
        IDENTITY_TOTP_MANAGE_REPLACE_CONFIRM,
        async ({ ctx, input }) => {
          try {
            await stepUp.require(
              ctx.principal,
              'identity.step_up.totp_replace',
              { clientRequestId: input.clientRequestId },
              input.stepUpApprovalId,
            );
            return await lifecycle.replaceConfirm(ctx.principal.userId, input, ctx.principal.sid);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
    }),
  });
}
