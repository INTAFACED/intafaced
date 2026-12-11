import { z } from 'zod';
import { protectedProcedure, router, TRPCError } from '@intafaced/contracts/trpc';
import { supportRecoveryCaseSchema } from '@intafaced/contracts/identity';
import {
  SupportRecoveryError,
  cancelSupportRecoveryCase,
  openSupportRecoveryCase,
  readSupportRecoveryCase,
  redeemSupportRecoveryLink,
  sendSupportRecoveryLink,
  type SupportRecoveryDeps,
} from './auth/support-recovery.js';
import { toTrpcError } from './router.js';
import { userCopy } from './user-copy.js';
import { IDENTITY_SUPPORT_RECOVERY_REDEEM } from '@intafaced/contracts/identity-support-recovery-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';

function mapError(err: unknown): never {
  if (err instanceof SupportRecoveryError) {
    const code =
      err.code === 'operator.denied' || err.code === 'identity.support_recovery_self'
        ? 'FORBIDDEN'
        : err.code === 'mfa.required' || err.code === 'identity.support_recovery_link_invalid'
          ? 'UNAUTHORIZED'
          : err.code === 'identity.support_recovery_not_found'
            ? 'NOT_FOUND'
            : 'PRECONDITION_FAILED';
    throw new TRPCError({ code, message: `${userCopy(err.code)} [${err.code}]`, cause: err });
  }
  throw toTrpcError(err);
}

export function createSupportRecoveryRouter(deps: () => SupportRecoveryDeps) {
  const caseId = z.object({ caseId: z.string().guid() }).strict();
  return router({
    supportRecovery: router({
      open: protectedProcedure
        .input(
          z
            .object({
              userId: z.string().guid(),
              reason: z.string().trim().min(1).max(500),
              requestId: z.string().trim().min(1).max(128),
            })
            .strict(),
        )
        .output(supportRecoveryCaseSchema)
        .mutation(async ({ ctx, input }) => {
          try {
            return await openSupportRecoveryCase(deps(), ctx, input);
          } catch (err) {
            return mapError(err);
          }
        }),
      case: protectedProcedure
        .input(caseId)
        .output(supportRecoveryCaseSchema)
        .query(async ({ ctx, input }) => {
          try {
            return await readSupportRecoveryCase(deps(), ctx, input.caseId);
          } catch (err) {
            return mapError(err);
          }
        }),
      sendLink: protectedProcedure
        .input(z.object({ caseId: z.string().guid(), approvalId: z.string().trim().min(1).max(128) }).strict())
        .output(supportRecoveryCaseSchema)
        .mutation(async ({ ctx, input }) => {
          try {
            return await sendSupportRecoveryLink(deps(), ctx, input);
          } catch (err) {
            return mapError(err);
          }
        }),
      cancel: protectedProcedure
        .input(caseId)
        .output(supportRecoveryCaseSchema)
        .mutation(async ({ ctx, input }) => {
          try {
            return await cancelSupportRecoveryCase(deps(), ctx, input.caseId);
          } catch (err) {
            return mapError(err);
          }
        }),
      redeem: mountRecord(
        IDENTITY_SUPPORT_RECOVERY_REDEEM,
        async ({ input }) => {
          try {
            return await redeemSupportRecoveryLink(deps(), input);
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
    }),
  });
}
