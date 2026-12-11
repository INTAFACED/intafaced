import { z } from 'zod';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { UnenrollPasskeyError } from './auth/unenroll-passkey.js';
import { factorActor, factorGateTrpcError, gateRemoveFactor } from './auth/factor-gate.js';
import { assertNotSecurityLocked } from './auth/security-lock.js';
import type { SecurityStepUp } from './auth/security-step-up.js';
import { unenrollOneOfTwo } from './auth/unenroll-one-of-two.js';
import { signinMethodTrpc } from './signin-methods-router.js';

export function createUnenrollPasskeyRouter(sql: Sql, stepUp?: SecurityStepUp) {
  return router({
    unenrollPasskey: scopedProcedure('identity:write')
      .input(
        z.object({
          credentialId: z.string().min(1),
          clientRequestId: z.string().min(1).max(128).optional(),
          stepUpApprovalId: z.string().min(1).max(128).nullish(),
        }),
      )
      .output(
        z.object({
          credentialId: z.string(),
          remaining: z.number().int(),
          sessionsRevoked: z.number().int(),
          keysRevoked: z.number().int(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        try {
          await gateRemoveFactor({
            assertUnlocked: () => assertNotSecurityLocked(sql, ctx.principal.userId),
            actor: factorActor(ctx.principal),
            principal: ctx.principal,
            stepUp,
            credentialId: input.credentialId,
            clientRequestId: input.clientRequestId,
            stepUpApprovalId: input.stepUpApprovalId,
          });
          return await unenrollOneOfTwo(sql, ctx.principal.userId, input.credentialId);
        } catch (err) {
          const gate = factorGateTrpcError(err);
          if (gate) throw gate;
          if (err instanceof UnenrollPasskeyError) {
            if (err.code === 'auth.not_found') {
              throw new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
            }
            throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
          }
          throw signinMethodTrpc(err) ?? err;
        }
      }),
  });
}
