import { z } from 'zod';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import {
  acceptOrgInvite,
  addOrgMember,
  assertOrgActor,
  assertOrgPlace,
  assertOrgRisk,
  createOrg,
  declineOrgInvite,
  grantOrgRole,
  listOrgInvites,
  OrgError,
} from './orgs/org-service.js';
import {
  createDmaHierarchyProduct,
  DmaHierarchyRefuseError,
  UNPUBLISHED_DMA_HIERARCHY_LAW,
  type DmaHierarchyLaw,
} from './orgs/dma-hierarchy.js';
import { getOrg, listOrgs, OrgAdminError, removeOrgMember, renameOrg } from './orgs/org-admin.js';
import {
  orgRoleSchema,
  IDENTITY_ACCEPT_ORG_INVITE,
  IDENTITY_DECLINE_ORG_INVITE,
  IDENTITY_LIST_ORG_INVITES,
  IDENTITY_LIST_ORGS,
} from '@intafaced/contracts/identity-list-orgs-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';

const dmaProductSchema = z.enum(['dma-broker', 'desk', 'shift']);

function toOrgTrpc(err: unknown): never {
  if (err instanceof OrgAdminError) {
    throw new TRPCError({ code: 'CONFLICT', message: `${err.message} [${err.code}]`, cause: err });
  }
  if (err instanceof DmaHierarchyRefuseError) {
    if (err.code === 'identity.dma.kind_required' || err.code === 'identity.dma.kind_invalid' || err.code === 'identity.dma.law_invalid') {
      throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
    }
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: `${err.message} [${err.residual}]`,
      cause: err,
    });
  }
  if (err instanceof OrgError) {
    if (
      err.code === 'org.not_found' ||
      err.code === 'org.member_not_found' ||
      err.code === 'org.actor_not_found' ||
      err.code === 'org.invite_not_found'
    ) {
      throw new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
    }
    if (
      err.code === 'org.membership_denied' ||
      err.code === 'org.not_admin' ||
      err.code === 'org.place_denied' ||
      err.code === 'org.risk_denied' ||
      err.code === 'org.second_approver_required' ||
      err.code === 'org.self_approval' ||
      err.code === 'org.second_approver_not_admin'
    ) {
      throw new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
    }
    if (err.code === 'org.already_member' || err.code === 'org.invite_pending') {
      throw new TRPCError({ code: 'CONFLICT', message: err.message, cause: err });
    }
    throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
  }
  throw err;
}

const inlineSchema1 = z.object({ name: z.string().min(1).max(128) });
const inlineSchema2 = z.object({ id: z.string().guid(), name: z.string(), createdBy: z.string().guid() });
const inlineSchema3 = z.object({
  orgId: z.string().guid(),
  memberId: z.string().guid(),
  role: orgRoleSchema,
  secondApproverId: z.string().guid().optional(),
});
const inlineSchema4 = z.object({
  orgId: z.string().guid(),
  userId: z.string().guid(),
  role: orgRoleSchema,
  status: z.literal('pending'),
});
const inlineSchema5 = z.object({
  orgId: z.string().guid(),
  memberId: z.string().guid(),
  role: orgRoleSchema,
  secondApproverId: z.string().guid().optional(),
});
const inlineSchema6 = z.object({
  orgId: z.string().guid(),
  userId: z.string().guid(),
  role: orgRoleSchema,
});
const inlineSchema7 = z.object({ orgId: z.string().guid() });
const inlineSchema8 = z.object({
  orgId: z.string().guid(),
  userId: z.string().guid(),
  role: orgRoleSchema,
});
const inlineSchema9 = z.object({ orgId: z.string().guid() });
const inlineSchema10 = z.object({
  orgId: z.string().guid(),
  userId: z.string().guid(),
  role: z.enum(['admin', 'trader']),
});
const inlineSchema11 = z.object({ orgId: z.string().guid() });
const inlineSchema12 = z.object({
  orgId: z.string().guid(),
  userId: z.string().guid(),
  role: z.enum(['admin', 'risk-manager']),
});
const inlineSchema13 = z.object({ orgId: z.string().guid(), kind: dmaProductSchema });
const inlineSchema14 = z.object({ orgId: z.string().guid(), kind: dmaProductSchema });
const inlineSchema15 = z.object({ orgId: z.string().guid() });
const inlineSchema16 = z.object({
  id: z.string().guid(),
  name: z.string(),
  createdBy: z.string().guid(),
  createdAt: z.string(),
  members: z.array(z.object({ userId: z.string().guid(), handle: z.string(), role: orgRoleSchema, since: z.string() })),
});
const inlineSchema17 = z.object({ orgId: z.string().guid(), memberId: z.string().guid() });
const inlineSchema18 = z.object({ orgId: z.string().guid(), userId: z.string().guid(), removed: z.literal(true) });
const inlineSchema19 = z.object({ orgId: z.string().guid(), name: z.string().max(256) });
const inlineSchema20 = z.object({ id: z.string().guid(), name: z.string(), changed: z.boolean() });

export function createOrgRouter(sql: Sql, dmaHierarchyLaw: DmaHierarchyLaw = UNPUBLISHED_DMA_HIERARCHY_LAW) {
  return router({
    createOrg: scopedProcedure('identity:write')
      .input(inlineSchema1)
      .output(inlineSchema2)
      .mutation(async ({ ctx, input }) => {
        try {
          return await createOrg(sql, ctx.principal.userId, input.name);
        } catch (err) {
          toOrgTrpc(err);
        }
      }),
    addOrgMember: scopedProcedure('identity:write')
      .input(inlineSchema3)
      .output(inlineSchema4)
      .mutation(async ({ ctx, input }) => {
        try {
          return await addOrgMember(sql, ctx.principal.userId, input.orgId, input.memberId, input.role, input.secondApproverId);
        } catch (err) {
          toOrgTrpc(err);
        }
      }),
    acceptOrgInvite: mountRecord(
      IDENTITY_ACCEPT_ORG_INVITE,
      async ({ ctx, input }) => {
        try {
          return await acceptOrgInvite(sql, ctx.principal.userId, input.orgId);
        } catch (err) {
          toOrgTrpc(err);
        }
      },
      codedRefusal,
    ),
    declineOrgInvite: mountRecord(
      IDENTITY_DECLINE_ORG_INVITE,
      async ({ ctx, input }) => {
        try {
          return await declineOrgInvite(sql, ctx.principal.userId, { orgId: input.orgId, memberId: input.memberId });
        } catch (err) {
          toOrgTrpc(err);
        }
      },
      codedRefusal,
    ),
    listOrgInvites: mountRecord(
      IDENTITY_LIST_ORG_INVITES,
      async ({ ctx }) => {
        try {
          return await listOrgInvites(sql, ctx.principal.userId);
        } catch (err) {
          toOrgTrpc(err);
        }
      },
      codedRefusal,
    ),
    grantOrgRole: scopedProcedure('identity:write')
      .input(inlineSchema5)
      .output(inlineSchema6)
      .mutation(async ({ ctx, input }) => {
        try {
          return await grantOrgRole(sql, ctx.principal.userId, input.orgId, input.memberId, input.role, input.secondApproverId);
        } catch (err) {
          toOrgTrpc(err);
        }
      }),
    assertOrgActor: scopedProcedure('identity:write')
      .input(inlineSchema7)
      .output(inlineSchema8)
      .mutation(async ({ ctx, input }) => {
        try {
          return await assertOrgActor(sql, ctx.principal.userId, input.orgId);
        } catch (err) {
          toOrgTrpc(err);
        }
      }),
    assertOrgPlace: scopedProcedure('identity:write')
      .input(inlineSchema9)
      .output(inlineSchema10)
      .mutation(async ({ ctx, input }) => {
        try {
          return await assertOrgPlace(sql, ctx.principal.userId, input.orgId);
        } catch (err) {
          toOrgTrpc(err);
        }
      }),
    assertOrgRisk: scopedProcedure('identity:write')
      .input(inlineSchema11)
      .output(inlineSchema12)
      .mutation(async ({ ctx, input }) => {
        try {
          return await assertOrgRisk(sql, ctx.principal.userId, input.orgId);
        } catch (err) {
          toOrgTrpc(err);
        }
      }),
    createDmaHierarchyProduct: scopedProcedure('identity:write')
      .input(inlineSchema13)
      .output(inlineSchema14)
      .mutation(async ({ ctx, input }) => {
        try {
          return await createDmaHierarchyProduct({
            sql,
            actorUserId: ctx.principal.userId,
            orgId: input.orgId,
            kind: input.kind,
            law: dmaHierarchyLaw,
          });
        } catch (err) {
          toOrgTrpc(err);
        }
      }),
    listOrgs: mountRecord(
      IDENTITY_LIST_ORGS,
      async ({ ctx }) => {
        try {
          return await listOrgs(sql, ctx.principal.userId);
        } catch (err) {
          toOrgTrpc(err);
        }
      },
      codedRefusal,
    ),
    getOrg: scopedProcedure('identity:read')
      .input(inlineSchema15)
      .output(inlineSchema16)
      .query(async ({ ctx, input }) => {
        try {
          return await getOrg(sql, ctx.principal.userId, input.orgId);
        } catch (err) {
          toOrgTrpc(err);
        }
      }),
    removeOrgMember: scopedProcedure('identity:write')
      .input(inlineSchema17)
      .output(inlineSchema18)
      .mutation(async ({ ctx, input }) => {
        try {
          return await removeOrgMember(sql, ctx.principal.userId, input.orgId, input.memberId);
        } catch (err) {
          toOrgTrpc(err);
        }
      }),
    renameOrg: scopedProcedure('identity:write')
      .input(inlineSchema19)
      .output(inlineSchema20)
      .mutation(async ({ ctx, input }) => {
        try {
          return await renameOrg(sql, ctx.principal.userId, input.orgId, input.name);
        } catch (err) {
          toOrgTrpc(err);
        }
      }),
  });
}
