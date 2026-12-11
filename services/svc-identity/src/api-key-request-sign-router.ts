import type { Queryable } from '@intafaced/db';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { AuthError, assertDelegateCannotGrant } from './auth/auth-service.js';
import { guardedApiKeyAction, type ApiKeyFactorGate } from './auth/api-key-fresh-factor.js';
import { ApiKeyRequestSignError, rotateSigningSecret, setApiKeyRequestSigning } from './auth/api-key-request-sign.js';
import { signsByDefault } from './auth/api-key-signs-by-default.js';
import { IDENTITY_ROTATE_SIGNING_SECRET } from '@intafaced/contracts/identity-rotate-signing-secret-procedures';
import { IDENTITY_SET_API_KEY_REQUEST_SIGNING } from '@intafaced/contracts/identity-set-api-key-request-signing-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';

function mapSignError(err: unknown): never {
  if (err instanceof AuthError && err.code === 'auth.delegate_cannot_grant') {
    throw new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
  }
  if (err instanceof ApiKeyRequestSignError && err.reason === 'auth.not_found') {
    throw new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
  }
  if (
    err instanceof ApiKeyRequestSignError &&
    (err.reason === 'auth.not_configured' || err.reason === 'auth.signature_not_required' || err.reason === 'auth.signing_required')
  ) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
  }
  if (err instanceof ApiKeyRequestSignError && err.reason === 'auth.signing_change_unset') {
    throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
  }
  throw err;
}

export function createApiKeyRequestSignRouter(
  sql: Sql,
  gate: ApiKeyFactorGate,
  encKey: Buffer | null = null,
  signingOptional = false,
) {
  return router({
    setApiKeyRequestSigning: mountRecord(
      IDENTITY_SET_API_KEY_REQUEST_SIGNING,
      async ({ ctx, input }) => {
        try {
          assertDelegateCannotGrant(ctx.principal.kid);
          const set = (db: Queryable) =>
            setApiKeyRequestSigning(
              db,
              ctx.principal.userId,
              input.keyId,
              {
                requireSignature: input.requireSignature,
                requireNonEmptyIpAllowlist: input.requireNonEmptyIpAllowlist,
              },
              encKey,
              signingOptional,
            );
          const placesOrders = async () => {
            const rows = await sql<Array<{ scopes: string[] }>>`
                SELECT scopes FROM api_keys WHERE id = ${input.keyId} AND user_id = ${ctx.principal.userId}
              `;
            return rows[0] ? signsByDefault(rows[0].scopes) : true;
          };
          const guarded =
            input.requireSignature === true || (input.requireSignature === false && signingOptional && (await placesOrders()));
          if (!guarded) return await set(sql);
          return await guardedApiKeyAction(
            gate,
            ctx.principal,
            input.factorProof,
            { action: 'signing_secret', keyId: input.keyId },
            (scope) => set(scope.tx),
          );
        } catch (err) {
          mapSignError(err);
        }
      },
      codedRefusal,
    ),
    rotateSigningSecret: mountRecord(
      IDENTITY_ROTATE_SIGNING_SECRET,
      async ({ ctx, input }) => {
        try {
          assertDelegateCannotGrant(ctx.principal.kid);
          return await guardedApiKeyAction(
            gate,
            ctx.principal,
            input.factorProof,
            { action: 'signing_secret', keyId: input.keyId },
            (scope) => rotateSigningSecret(scope.tx, ctx.principal.userId, input.keyId, encKey),
          );
        } catch (err) {
          mapSignError(err);
        }
      },
      codedRefusal,
    ),
  });
}
