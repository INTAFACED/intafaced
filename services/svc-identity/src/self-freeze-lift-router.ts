import { router, TRPCError } from '@intafaced/contracts/trpc';
import { SelfFreezeLiftError, type SelfFreezeLift } from './auth/self-freeze-lift.js';
import { SecurityStepUpError, toSecurityStepUpTrpc, type SecurityStepUp } from './auth/security-step-up.js';
import { userCopy } from './user-copy.js';
import {
  IDENTITY_SELF_FREEZE_MANAGE_ASK,
  IDENTITY_SELF_FREEZE_MANAGE_LIFT,
  IDENTITY_SELF_FREEZE_MANAGE_WAIT,
} from '@intafaced/contracts/identity-self-freeze-manage-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';

function mapError(err: unknown): never {
  if (err instanceof SelfFreezeLiftError) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: userCopy(err.code),
      cause: err.availableAt
        ? {
            code: err.code,
            availableAt: err.availableAt.toISOString(),
            ...(err.secondsLeft ? { details: { retryAfterSeconds: err.secondsLeft } } : {}),
          }
        : { code: err.code },
    });
  }
  return toSecurityStepUpTrpc(err);
}

export function createSelfFreezeLiftRouter(lift: SelfFreezeLift, stepUp: SecurityStepUp) {
  return router({
    selfFreezeManage: router({
      wait: mountRecord(IDENTITY_SELF_FREEZE_MANAGE_WAIT, () => ({ waitSeconds: lift.wait() }), codedRefusal),
      ask: mountRecord(
        IDENTITY_SELF_FREEZE_MANAGE_ASK,
        async ({ ctx }) => {
          try {
            if (ctx.principal.kid || ctx.principal.sub_account) throw new SecurityStepUpError('identity.delegated_refused');
            const ask = await lift.ask(ctx.principal.userId);
            return { ask: ask && { ...ask, askedAt: ask.askedAt.toISOString(), availableAt: ask.availableAt.toISOString() } };
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
      lift: mountRecord(
        IDENTITY_SELF_FREEZE_MANAGE_LIFT,
        async ({ ctx, input }) => {
          try {
            lift.assertConfigured();
            await lift.assertDue(ctx.principal.userId);
            await stepUp.require(
              ctx.principal,
              'identity.step_up.self_freeze_lift',
              { clientRequestId: input.clientRequestId },
              input.stepUpApprovalId,
            );
            const done = await lift.lift(ctx.principal.userId);
            return { frozen: false as const, changed: done.changed, liftedAt: done.liftedAt ? done.liftedAt.toISOString() : null };
          } catch (err) {
            return mapError(err);
          }
        },
        codedRefusal,
      ),
    }),
  });
}
