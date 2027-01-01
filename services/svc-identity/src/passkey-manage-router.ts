import { router, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import {
  normalizePasskeyLabel,
  PasskeyManageError,
  passkeySettings,
  renamePasskey,
  setPasskeyPurposes,
  setPasskeySecondStep,
} from './auth/passkey-manage.js';
import { encodePurposes, parsePurposes } from './auth/passkey-purposes.js';
import { factorGateTrpcError } from './auth/factor-gate.js';
import type { SecurityStepUp } from './auth/security-step-up.js';
import { IDENTITY_LIST_PASSKEYS } from '@intafaced/contracts/identity-list-passkeys-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';
import { IDENTITY_SET_PASSKEY_PURPOSES } from '@intafaced/contracts/identity-set-passkey-purposes-procedures';
import { IDENTITY_SET_PASSKEY_SECOND_STEP } from '@intafaced/contracts/identity-set-passkey-second-step-procedures';
import { IDENTITY_RENAME_PASSKEY } from '@intafaced/contracts/identity-rename-passkey-procedures';

function mapManage(err: unknown): never {
  if (err instanceof PasskeyManageError) {
    const code =
      err.code === 'auth.not_found'
        ? 'NOT_FOUND'
        : err.code === 'auth.account_frozen'
          ? 'FORBIDDEN'
          : err.code === 'auth.webauthn_not_enrolled'
            ? 'PRECONDITION_FAILED'
            : 'BAD_REQUEST';
    throw new TRPCError({ code, message: err.code, cause: err });
  }
  throw factorGateTrpcError(err) ?? err;
}

export function createPasskeyManageRouter(sql: Sql, stepUp: SecurityStepUp, limits: { readonly maxPerAccount?: number | undefined } = {}) {
  return router({
    listPasskeys: mountRecord(
      IDENTITY_LIST_PASSKEYS,
      async ({ ctx, input }) => {
        try {
          return { ...(await passkeySettings(sql, ctx.principal.userId, input.limit)), maxPerAccount: limits.maxPerAccount ?? null };
        } catch (err) {
          return mapManage(err);
        }
      },
      codedRefusal,
    ),
    renamePasskey: mountRecord(
      IDENTITY_RENAME_PASSKEY,
      async ({ ctx, input }) => {
        try {
          const label = normalizePasskeyLabel(input.label);
          await stepUp.require(
            ctx.principal,
            'identity.step_up.passkey_rename',
            { credentialId: input.credentialId, label, clientRequestId: input.clientRequestId },
            input.stepUpApprovalId,
          );
          return await renamePasskey(sql, ctx.principal.userId, input.credentialId, label);
        } catch (err) {
          return mapManage(err);
        }
      },
      codedRefusal,
    ),
    setPasskeyPurposes: mountRecord(
      IDENTITY_SET_PASSKEY_PURPOSES,
      async ({ ctx, input }) => {
        try {
          const purposes = parsePurposes(input.purposes);
          if (!purposes) throw new PasskeyManageError('identity.passkey_purposes_invalid');
          await stepUp.require(
            ctx.principal,
            'identity.step_up.passkey_purposes',
            { credentialId: input.credentialId, purposes: encodePurposes(purposes), clientRequestId: input.clientRequestId },
            input.stepUpApprovalId,
          );
          return await setPasskeyPurposes(sql, ctx.principal.userId, input.credentialId, purposes);
        } catch (err) {
          return mapManage(err);
        }
      },
      codedRefusal,
    ),
    setPasskeySecondStep: mountRecord(
      IDENTITY_SET_PASSKEY_SECOND_STEP,
      async ({ ctx, input }) => {
        try {
          await stepUp.require(
            ctx.principal,
            'identity.step_up.passkey_second_step',
            { on: input.on ? 'on' : 'off', clientRequestId: input.clientRequestId },
            input.stepUpApprovalId,
          );
          return { secondStep: await setPasskeySecondStep(sql, ctx.principal.userId, input.on) };
        } catch (err) {
          return mapManage(err);
        }
      },
      codedRefusal,
    ),
  });
}
