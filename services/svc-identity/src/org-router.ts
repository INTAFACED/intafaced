import { z } from 'zod';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { OrgError } from './orgs/org-service.js';
import { listOrgs, OrgAdminError, removeOrgMember } from './orgs/org-admin.js';
import { IDENTITY_LIST_ORGS } from '@intafaced/contracts/identity-list-orgs-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';

function toOrgTrpc(err: unknown): never {
  if (err instanceof OrgAdminError) {
    throw new TRPCError({ code: 'CONFLICT', message: `${err.message} [${err.code}]`, cause: err });
  }
  if (err instanceof OrgError) {
    if (err.code === 'org.not_found' || err.code === 'org.member_not_found') {
      throw new TRPCError({ code: 'NOT_FOUND', message: err.message, cause: err });
    }
    if (err.code === 'org.membership_denied' || err.code === 'org.not_admin') {
      throw new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
    }
    throw new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
  }
  throw err;
}

const inlineSchema1 = z.object({ orgId: z.string().guid(), memberId: z.string().guid() });
const inlineSchema2 = z.object({ orgId: z.string().guid(), userId: z.string().guid(), removed: z.literal(true) });

export function createOrgRouter(sql: Sql) {
  return router({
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
    removeOrgMember: scopedProcedure('identity:write')
      .input(inlineSchema1)
      .output(inlineSchema2)
      .mutation(async ({ ctx, input }) => {
        try {
          return await removeOrgMember(sql, ctx.principal.userId, input.orgId, input.memberId);
        } catch (err) {
          toOrgTrpc(err);
        }
      }),
  });
}
