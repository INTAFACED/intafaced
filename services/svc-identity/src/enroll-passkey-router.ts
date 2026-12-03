import { z } from 'zod';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import {
  beginEnrollPasskey,
  enrollPasskey,
  EnrollPasskeyError,
  sqlPasskeyChallenges,
  toRegistrationResponseJSON,
  type PasskeyRp,
} from './auth/enroll-passkey.js';
import { factorActor, factorGateTrpcError, gateAddFactor, readSecondFactor } from './auth/factor-gate.js';
import { assertNotSecurityLocked } from './auth/security-lock.js';
import type { SecurityStepUp } from './auth/security-step-up.js';

const stepUpFields = {
  label: z.string().max(256).optional(),
  clientRequestId: z.string().min(1).max(128).optional(),
  stepUpApprovalId: z.string().min(1).max(128).nullish(),
};

const beginEnrollInput = z.object(stepUpFields).optional();

const registrationResponse = z.object({
  id: z.string().min(1),
  rawId: z.string().min(1),
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: z.string().min(1),
    attestationObject: z.string().min(1),
    transports: z.array(z.string()).optional(),
  }),
  clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
  ...stepUpFields,
});

/**
 * Top-level enroll (not nested under webauthn) so mergeRouters cannot replace
 * webauthn.registerVerify. identity:write. RP id/origin required. No invented secret.
 */
export function createEnrollPasskeyRouter(
  sql: Sql,
  rp: PasskeyRp,
  privilegedUserIds: readonly string[] = [],
  limits: { readonly maxPerAccount?: number | undefined } = {},
  stepUp?: SecurityStepUp,
) {
  const challenges = sqlPasskeyChallenges(sql);
  return router({
    beginEnrollPasskey: scopedProcedure('identity:write')
      .input(beginEnrollInput)
      .mutation(async ({ ctx, input }) => {
        try {
          await gateAddFactor({
            hasSecondFactor: () => readSecondFactor(sql, ctx.principal.userId),
            assertUnlocked: () => assertNotSecurityLocked(sql, ctx.principal.userId),
            actor: factorActor(ctx.principal, privilegedUserIds),
            principal: ctx.principal,
            stepUp,
            mode: 'assertHeld',
            scope: 'identity.step_up.passkey_add',
            fields: { label: input?.label ?? '', clientRequestId: input?.clientRequestId ?? '' },
            clientRequestId: input?.clientRequestId,
            stepUpApprovalId: input?.stepUpApprovalId,
          });
          return await beginEnrollPasskey(sql, ctx.principal.userId, rp, challenges);
        } catch (err) {
          const gate = factorGateTrpcError(err);
          if (gate) throw gate;
          if (err instanceof EnrollPasskeyError) {
            if (err.code === 'auth.not_found') {
              throw new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
            }
            throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
          }
          throw err;
        }
      }),
    enrollPasskey: scopedProcedure('identity:write')
      .input(registrationResponse)
      .output(z.object({ credentialId: z.string() }))
      .mutation(async ({ ctx, input }) => {
        try {
          const actor = await gateAddFactor({
            hasSecondFactor: () => readSecondFactor(sql, ctx.principal.userId),
            assertUnlocked: () => assertNotSecurityLocked(sql, ctx.principal.userId),
            actor: factorActor(ctx.principal, privilegedUserIds),
            principal: ctx.principal,
            stepUp,
            mode: 'require',
            scope: 'identity.step_up.passkey_add',
            fields: { label: input.label ?? '', clientRequestId: input.clientRequestId ?? '' },
            clientRequestId: input.clientRequestId,
            stepUpApprovalId: input.stepUpApprovalId,
          });
          return await enrollPasskey(
            sql,
            ctx.principal.userId,
            rp,
            toRegistrationResponseJSON(input),
            challenges,
            actor,
            undefined,
            limits,
          );
        } catch (err) {
          const gate = factorGateTrpcError(err);
          if (gate) throw gate;
          if (err instanceof EnrollPasskeyError) {
            if (err.code === 'auth.not_found') {
              throw new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
            }
            throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
          }
          throw err;
        }
      }),
  });
}
