import { z } from 'zod';
import { router, scopedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { DEATH_NOTICE_REPORTERS, deathNoticeViewSchema } from '@intafaced/contracts/identity-recovery';
import {
  DeathNoticeError,
  confirmDeathNotice,
  listDeathNotices,
  recordDeathNotice,
  rejectDeathNotice,
  type DeathNoticeDeps,
} from './auth/death-notices.js';
import { toTrpcError } from './router.js';
import { userCopy } from './user-copy.js';

function mapError(err: unknown): never {
  if (err instanceof DeathNoticeError) {
    const code =
      err.code === 'operator.denied' || err.code === 'identity.death_notice_self'
        ? 'FORBIDDEN'
        : err.code === 'mfa.required'
          ? 'UNAUTHORIZED'
          : err.code === 'identity.death_notice_not_found'
            ? 'NOT_FOUND'
            : 'PRECONDITION_FAILED';
    throw new TRPCError({ code, message: `${userCopy(err.code)} [${err.code}]`, cause: err });
  }
  throw toTrpcError(err);
}

const inlineSchema1 = z.object({ noticeId: z.string().guid() }).strict();
const inlineSchema2 = z
  .object({
    userId: z.string().guid(),
    caseRef: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9._:/-]+$/),
    reporterKind: z.enum(DEATH_NOTICE_REPORTERS),
    evidenceDocumentIds: z.array(z.string().guid()).max(20),
    receivedAt: z.string().datetime({ offset: true }),
  })
  .strict();
const inlineSchema3 = z.object({ userId: z.string().guid() }).strict();
const inlineSchema4 = z.array(deathNoticeViewSchema);
const inlineSchema5 = z.object({ noticeId: z.string().guid(), approvalId: z.string().trim().min(1).max(128) }).strict();

export function createDeathNoticesRouter(deps: () => DeathNoticeDeps) {
  const noticeId = inlineSchema1;
  return router({
    deathNotice: router({
      record: scopedProcedure('admin:compliance')
        .input(inlineSchema2)
        .output(deathNoticeViewSchema)
        .mutation(async ({ ctx, input }) => {
          try {
            return await recordDeathNotice(deps(), ctx, input);
          } catch (err) {
            return mapError(err);
          }
        }),
      forAccount: scopedProcedure('admin:compliance')
        .input(inlineSchema3)
        .output(inlineSchema4)
        .query(async ({ ctx, input }) => {
          try {
            return await listDeathNotices(deps(), ctx, input.userId);
          } catch (err) {
            return mapError(err);
          }
        }),
      reject: scopedProcedure('admin:compliance')
        .input(noticeId)
        .output(deathNoticeViewSchema)
        .mutation(async ({ ctx, input }) => {
          try {
            return await rejectDeathNotice(deps(), ctx, input.noticeId);
          } catch (err) {
            return mapError(err);
          }
        }),
      confirm: scopedProcedure('admin:compliance')
        .input(inlineSchema5)
        .output(deathNoticeViewSchema)
        .mutation(async ({ ctx, input }) => {
          try {
            return await confirmDeathNotice(deps(), ctx, input);
          } catch (err) {
            return mapError(err);
          }
        }),
    }),
  });
}
