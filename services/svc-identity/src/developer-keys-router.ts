import { router, TRPCError } from '@intafaced/contracts/trpc';
import {
  DEVELOPER_KEY_REFUSALS,
  DEVELOPER_TEAM_REFUSAL_STATUS,
  IDENTITY_DEVELOPER_KEYS_APPROVALS,
  IDENTITY_DEVELOPER_KEYS_CALLS,
  IDENTITY_DEVELOPER_KEYS_GET,
  IDENTITY_DEVELOPER_KEYS_HOLD_AGENT_ACTION,
  IDENTITY_DEVELOPER_KEYS_LIST,
  IDENTITY_DEVELOPER_KEYS_OPERATOR_AUDIT,
  IDENTITY_DEVELOPER_KEYS_RECORD_CALL,
  IDENTITY_DEVELOPER_KEYS_REPORT_LEAKED,
  IDENTITY_DEVELOPER_KEYS_REVOKE,
  IDENTITY_DEVELOPER_KEYS_ROTATION_REQUEST,
  IDENTITY_DEVELOPER_KEYS_SCOPES,
  IDENTITY_DEVELOPER_KEYS_SET_TEAM_ROLE,
  IDENTITY_DEVELOPER_KEYS_TEAM,
} from '@intafaced/contracts/identity-developer-keys-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';
import { ApiKeyCallsError, listApiKeyCalls, recordApiKeyCall } from './auth/api-key-calls.js';
import { AgentKeyApprovalError, holdAgentKeyAction, listAgentKeyApprovals } from './auth/agent-key-approvals.js';
import { rotateDeveloperKey } from './auth/developer-key-rotate.js';
import { LeakedKeyError, operatorKeyAudit, reportLeakedKey } from './ops/leaked-api-key.js';
import { approveByPerson, RotationRequestError, waitingRotation } from './auth/key-rotation-requests.js';
import {
  createDeveloperKey,
  describeKeyScopes,
  DeveloperKeyError,
  getDeveloperKey,
  listDeveloperKeys,
  checkRevokeReason,
  revokeDeveloperKey,
  setDeveloperKeyExpiry,
  toRecord,
  type DeveloperKeysDeps,
} from './auth/developer-keys.js';
import { developerTeam, DeveloperTeamError, revokeOrgKey, setDeveloperRole } from './auth/developer-team.js';
import { MintApiKeyPasskeyError } from './auth/mint-api-key-passkey.js';
import { userCopy } from './user-copy.js';
import {
  IDENTITY_DEVELOPER_KEYS_CREATE,
  IDENTITY_DEVELOPER_KEYS_ROTATE,
  IDENTITY_DEVELOPER_KEYS_APPROVE_ROTATION,
  IDENTITY_DEVELOPER_KEYS_SET_EXPIRY,
} from '@intafaced/contracts/identity-developer-keys-records';

export const DEVELOPER_KEY_STATUS: Record<DeveloperKeyError['code'], TRPCError['code']> = DEVELOPER_KEY_REFUSALS;

const DEVELOPER_TEAM_STATUS: Record<DeveloperTeamError['code'], TRPCError['code']> = DEVELOPER_TEAM_REFUSAL_STATUS;

function refused(err: unknown): never {
  if (err instanceof DeveloperTeamError) {
    throw new TRPCError({ code: DEVELOPER_TEAM_STATUS[err.code], message: `${userCopy(err.code)} [${err.code}]`, cause: err });
  }
  if (err instanceof DeveloperKeyError) {
    throw new TRPCError({ code: DEVELOPER_KEY_STATUS[err.code], message: `${userCopy(err.code)} [${err.code}]`, cause: err });
  }
  if (err instanceof MintApiKeyPasskeyError && err.code !== 'auth.not_found') {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: `${userCopy(err.code)} [${err.code}]`, cause: err });
  }
  throw err;
}

function leakRefused(err: unknown): never {
  if (err instanceof LeakedKeyError) {
    throw new TRPCError({ code: 'FORBIDDEN', message: `${err.message} [${err.code}]`, cause: err });
  }
  throw err;
}

const ROTATION_REQUEST_STATUS: Record<RotationRequestError['code'], TRPCError['code']> = {
  'identity.key_not_found': 'NOT_FOUND',
  'identity.key_not_live': 'PRECONDITION_FAILED',
  'identity.rotation_request_not_found': 'NOT_FOUND',
  'identity.rotation_self_approval': 'FORBIDDEN',
  'identity.rotation_approver_not_person': 'FORBIDDEN',
  'identity.rotation_key_only': 'BAD_REQUEST',
};

function rotationRefused(err: unknown): never {
  if (err instanceof RotationRequestError) {
    throw new TRPCError({ code: ROTATION_REQUEST_STATUS[err.code], message: `${err.message} [${err.code}]`, cause: err });
  }
  refused(err);
}

function assertSignedInPerson(principal: { kid?: string | undefined; sub_account?: string | undefined }): void {
  if (principal.kid || principal.sub_account) {
    throw new TRPCError({ code: 'FORBIDDEN', message: `${userCopy('identity.delegated_refused')} [identity.delegated_refused]` });
  }
}

export function createDeveloperKeysRouter(deps: DeveloperKeysDeps) {
  return router({
    developerKeys: router({
      list: mountRecord(
        IDENTITY_DEVELOPER_KEYS_LIST,
        async ({ ctx, input }) => {
          assertSignedInPerson(ctx.principal);
          return listDeveloperKeys(deps, ctx.principal.userId, input.limit);
        },
        codedRefusal,
      ),

      get: mountRecord(
        IDENTITY_DEVELOPER_KEYS_GET,
        async ({ ctx, input }) => {
          assertSignedInPerson(ctx.principal);
          try {
            return await getDeveloperKey(deps, ctx.principal.userId, input.keyId);
          } catch (err) {
            refused(err);
          }
        },
        codedRefusal,
      ),

      revoke: mountRecord(
        IDENTITY_DEVELOPER_KEYS_REVOKE,
        async ({ ctx, input }) => {
          assertSignedInPerson(ctx.principal);
          try {
            if (input.orgId !== undefined) {
              const done = await revokeOrgKey(
                deps.sql,
                input.orgId,
                ctx.principal.userId,
                input.keyId,
                checkRevokeReason(input.reason),
                deps.developerRoles ?? null,
              );
              if (!done) throw new DeveloperKeyError('No key with this id in this organisation', 'identity.key_not_found');
              return { record: toRecord(done.row), changed: done.changed };
            }
            return await revokeDeveloperKey(deps, ctx.principal.userId, input);
          } catch (err) {
            refused(err);
          }
        },
        codedRefusal,
      ),

      team: mountRecord(
        IDENTITY_DEVELOPER_KEYS_TEAM,
        async ({ ctx, input }) => {
          assertSignedInPerson(ctx.principal);
          try {
            return await developerTeam(deps.sql, input.orgId, ctx.principal.userId, deps.developerRoles ?? null);
          } catch (err) {
            refused(err);
          }
        },
        codedRefusal,
      ),

      setTeamRole: mountRecord(
        IDENTITY_DEVELOPER_KEYS_SET_TEAM_ROLE,
        async ({ ctx, input }) => {
          assertSignedInPerson(ctx.principal);
          try {
            return await setDeveloperRole(deps.sql, ctx.principal.userId, input, deps.developerRoles ?? null);
          } catch (err) {
            refused(err);
          }
        },
        codedRefusal,
      ),

      reportLeaked: mountRecord(
        IDENTITY_DEVELOPER_KEYS_REPORT_LEAKED,
        async ({ ctx, input }) => {
          try {
            return await reportLeakedKey(deps.sql, ctx, input.key);
          } catch (err) {
            leakRefused(err);
          }
        },
        codedRefusal,
      ),

      operatorAudit: mountRecord(
        IDENTITY_DEVELOPER_KEYS_OPERATOR_AUDIT,
        async ({ ctx, input }) => {
          try {
            return await operatorKeyAudit(deps.sql, ctx, input.keyId);
          } catch (err) {
            leakRefused(err);
          }
        },
        codedRefusal,
      ),

      rotationRequest: mountRecord(
        IDENTITY_DEVELOPER_KEYS_ROTATION_REQUEST,
        async ({ ctx, input }) => {
          assertSignedInPerson(ctx.principal);
          return { request: await waitingRotation(deps.sql, ctx.principal.userId, input.keyId) };
        },
        codedRefusal,
      ),

      scopes: mountRecord(
        IDENTITY_DEVELOPER_KEYS_SCOPES,
        ({ ctx }) => {
          assertSignedInPerson(ctx.principal);
          return { scopes: describeKeyScopes(ctx.principal.scopes) };
        },
        codedRefusal,
      ),

      approvals: mountRecord(
        IDENTITY_DEVELOPER_KEYS_APPROVALS,
        async ({ ctx, input }) => {
          assertSignedInPerson(ctx.principal);
          return listAgentKeyApprovals(deps.sql, ctx.principal.userId, input.limit);
        },
        codedRefusal,
      ),

      calls: mountRecord(
        IDENTITY_DEVELOPER_KEYS_CALLS,
        async ({ ctx, input }) => {
          assertSignedInPerson(ctx.principal);
          try {
            return await listApiKeyCalls(deps.sql, ctx.principal.userId, input);
          } catch (err) {
            if (err instanceof ApiKeyCallsError) {
              throw new TRPCError({ code: 'NOT_FOUND', message: `${userCopy(err.code)} [${err.code}]`, cause: err });
            }
            throw err;
          }
        },
        codedRefusal,
      ),

      recordCall: mountRecord(IDENTITY_DEVELOPER_KEYS_RECORD_CALL, ({ input }) => recordApiKeyCall(deps.sql, input), codedRefusal),

      holdAgentAction: mountRecord(
        IDENTITY_DEVELOPER_KEYS_HOLD_AGENT_ACTION,
        async ({ input }) => {
          try {
            return await holdAgentKeyAction(deps.sql, input);
          } catch (err) {
            if (err instanceof AgentKeyApprovalError) {
              throw new TRPCError({ code: 'NOT_FOUND', message: `${userCopy(err.code)} [${err.code}]`, cause: err });
            }
            throw err;
          }
        },
        codedRefusal,
      ),

      create: mountRecord(
        IDENTITY_DEVELOPER_KEYS_CREATE,
        async ({ ctx, input }) => {
          assertSignedInPerson(ctx.principal);
          try {
            return await createDeveloperKey(deps, ctx.principal, input);
          } catch (err) {
            refused(err);
          }
        },
        codedRefusal,
      ),

      setExpiry: mountRecord(
        IDENTITY_DEVELOPER_KEYS_SET_EXPIRY,
        async ({ ctx, input }) => {
          if (ctx.principal.kid) {
            throw new TRPCError({ code: 'FORBIDDEN', message: `${userCopy('auth.delegate_cannot_grant')} [auth.delegate_cannot_grant]` });
          }
          assertSignedInPerson(ctx.principal);
          try {
            return await setDeveloperKeyExpiry(deps, ctx.principal, input);
          } catch (err) {
            refused(err);
          }
        },
        codedRefusal,
      ),

      rotate: mountRecord(
        IDENTITY_DEVELOPER_KEYS_ROTATE,
        async ({ ctx, input }) => {
          assertSignedInPerson(ctx.principal);
          try {
            return await rotateDeveloperKey(deps, ctx.principal, input);
          } catch (err) {
            refused(err);
          }
        },
        codedRefusal,
      ),

      approveRotation: mountRecord(
        IDENTITY_DEVELOPER_KEYS_APPROVE_ROTATION,
        async ({ ctx, input }) => {
          assertSignedInPerson(ctx.principal);
          try {
            return await approveByPerson(deps, ctx.principal, input);
          } catch (err) {
            rotationRefused(err);
          }
        },
        codedRefusal,
      ),
    }),
  });
}
