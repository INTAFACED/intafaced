import type { OutreachPublicErrorCode } from '@intafaced/contracts';
import { outreachAddInterestsInputSchema } from '@intafaced/contracts/outreach-interests';
import { outreachPublicSettingsSetInputSchema, outreachPublicSettingsSchema } from '@intafaced/contracts/outreach-public';
import { TRPCError } from '@trpc/server';
import type { Context } from '@intafaced/contracts';
import {
  outreachCaptureInputSchema,
  outreachCaptureReceiptSchema,
  outreachContinuationInputSchema,
  outreachDraftSchema,
  outreachQuestionnaireInputSchema,
} from '@intafaced/contracts/outreach-crm';
import { router, publicProcedure, scopedProcedure } from '@intafaced/contracts/trpc';
import { OPS_OUTREACH_PUBLIC_SETTINGS } from '@intafaced/contracts/ops-public-procedures';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import type { OutreachCrm } from './crm.js';
import { OutreachError } from './config.js';
import type { FounderAuthority } from './authority.js';
import { PublicSettingsStaleError, publicChangesOf, type PublicSettingsBook } from './public-settings.js';
import {
  OPS_OUTREACH_PRIVACY_RETENTION_STATUS,
  OPS_OUTREACH_OWNERS,
  OPS_OUTREACH_LIST_OPPORTUNITIES,
  OPS_OUTREACH_METRICS,
  OPS_OUTREACH_UPSERT_CAMPAIGN,
  OPS_OUTREACH_UPSERT_SOURCE_MAPPING,
  OPS_OUTREACH_PRIVACY_RETENTION_REVIEW_STATUS,
  OPS_OUTREACH_PRIVACY_PREVIEW,
  OPS_OUTREACH_PRIVACY_STATUS,
  OPS_OUTREACH_PRIVACY_RETENTION_REVIEW,
  OPS_OUTREACH_PRIVACY_BEGIN,
  OPS_OUTREACH_PRIVACY_ADVANCE,
} from '@intafaced/contracts/ops-outreach-procedures';

function abuseKey(ctx: Context): string {
  const key = (ctx as Context & { outreachAbuseKey?: string }).outreachAbuseKey;
  if (!key) throw new OutreachError('ops.crm.abuse_context_unavailable');
  return key;
}
async function mapped<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof OutreachError) {
      let code: 'FORBIDDEN' | 'TOO_MANY_REQUESTS' | 'PRECONDITION_FAILED' = 'PRECONDITION_FAILED';
      if (error.code === 'ops.crm.operator_forbidden') code = 'FORBIDDEN';
      if (error.code === 'ops.crm.rate_limited') code = 'TOO_MANY_REQUESTS';
      throw new TRPCError({
        code,
        message: error.code,
        cause: error,
      });
    }
    throw error;
  }
}
function settingsBook(book: PublicSettingsBook | undefined): PublicSettingsBook {
  if (!book) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'ops.crm.storage_unconfigured' });
  return book;
}

const storageRefusal: RefusalOf = (err) =>
  err instanceof TRPCError && err.message === 'ops.crm.storage_unconfigured' ? { code: err.message, error: err } : undefined;

export function createOutreachRouter(crm: OutreachCrm, authority: FounderAuthority, publicSettings?: PublicSettingsBook) {
  const staffWrite = scopedProcedure('ops:write').use(async ({ ctx, next }) =>
    mapped(async () => {
      await authority(ctx);
      return next({ ctx });
    }),
  );
  return router({
    privacyPreview: mountRecord(
      OPS_OUTREACH_PRIVACY_PREVIEW,
      ({ input, ctx }) => mapped(() => crm.privacy.preview(input, ctx.principal!.userId)),
      {
        refusalOf: storageRefusal,
        checks: {
          authority: (ctx) =>
            mapped(async () => {
              await authority(ctx);
            }),
        },
      },
    ),
    privacyBegin: mountRecord(
      OPS_OUTREACH_PRIVACY_BEGIN,
      ({ input, ctx }) => mapped(() => crm.privacy.begin(input, ctx.principal!.userId)),
      {
        refusalOf: storageRefusal,
        checks: {
          authority: (ctx) =>
            mapped(async () => {
              await authority(ctx);
            }),
        },
      },
    ),
    privacyAdvance: mountRecord(
      OPS_OUTREACH_PRIVACY_ADVANCE,
      ({ input, ctx }) => mapped(() => crm.privacy.advance(input, ctx.principal!.userId)),
      {
        refusalOf: storageRefusal,
        checks: {
          authority: (ctx) =>
            mapped(async () => {
              await authority(ctx);
            }),
        },
      },
    ),
    privacyStatus: mountRecord(
      OPS_OUTREACH_PRIVACY_STATUS,
      ({ input, ctx }) => mapped(() => crm.privacy.status(input, ctx.principal!.userId)),
      {
        refusalOf: storageRefusal,
        checks: {
          authority: (ctx) =>
            mapped(async () => {
              await authority(ctx);
            }),
        },
      },
    ),
    privacyRetentionStatus: mountRecord(
      OPS_OUTREACH_PRIVACY_RETENTION_STATUS,
      ({ ctx }) => mapped(() => crm.privacy.retentionStatus(ctx.principal!.userId)),
      {
        refusalOf: storageRefusal,
        checks: {
          authority: (ctx) =>
            mapped(async () => {
              await authority(ctx);
            }),
        },
      },
    ),
    privacyRetentionReviewStatus: mountRecord(
      OPS_OUTREACH_PRIVACY_RETENTION_REVIEW_STATUS,
      ({ input, ctx }) => mapped(() => crm.privacy.retentionReviewStatus(input, ctx.principal!.userId)),
      {
        refusalOf: storageRefusal,
        checks: {
          authority: (ctx) =>
            mapped(async () => {
              await authority(ctx);
            }),
        },
      },
    ),
    privacyRetentionReview: mountRecord(
      OPS_OUTREACH_PRIVACY_RETENTION_REVIEW,
      ({ input, ctx }) => mapped(() => crm.privacy.retentionReview(input, ctx.principal!.userId)),
      {
        refusalOf: storageRefusal,
        checks: {
          authority: (ctx) =>
            mapped(async () => {
              await authority(ctx);
            }),
        },
      },
    ),
    capture: publicProcedure
      .input(outreachCaptureInputSchema)
      .output(outreachCaptureReceiptSchema)
      .mutation(({ input, ctx }) => mapped(() => crm.capture(input, abuseKey(ctx)))),
    resume: publicProcedure
      .input(outreachContinuationInputSchema)
      .output(outreachDraftSchema)
      .mutation(({ input, ctx }) => mapped(() => crm.resume(input, abuseKey(ctx)))),
    answer: publicProcedure
      .input(outreachQuestionnaireInputSchema)
      .output(outreachDraftSchema)
      .mutation(({ input, ctx }) => mapped(() => crm.answer(input, abuseKey(ctx)))),
    addInterests: publicProcedure
      .input(outreachAddInterestsInputSchema)
      .output(outreachDraftSchema)
      .mutation(({ input, ctx }) => mapped(() => crm.addInterests(input, abuseKey(ctx)))),
    listOpportunities: mountRecord(OPS_OUTREACH_LIST_OPPORTUNITIES, ({ input }) => mapped(() => crm.listOpportunities(input)), {
      refusalOf: storageRefusal,
      checks: {
        authority: (ctx) =>
          mapped(async () => {
            await authority(ctx);
          }),
      },
    }),
    upsertCampaign: mountRecord(
      OPS_OUTREACH_UPSERT_CAMPAIGN,
      ({ input, ctx }) => mapped(() => crm.upsertCampaign(input, ctx.principal!.userId)),
      {
        refusalOf: storageRefusal,
        checks: {
          authority: (ctx) =>
            mapped(async () => {
              await authority(ctx);
            }),
        },
      },
    ),
    upsertSourceMapping: mountRecord(
      OPS_OUTREACH_UPSERT_SOURCE_MAPPING,
      ({ input, ctx }) => mapped(() => crm.upsertSourceMapping(input, ctx.principal!.userId)),
      {
        refusalOf: storageRefusal,
        checks: {
          authority: (ctx) =>
            mapped(async () => {
              await authority(ctx);
            }),
        },
      },
    ),
    metrics: mountRecord(OPS_OUTREACH_METRICS, ({ input, ctx }) => mapped(() => crm.metrics(input)), {
      refusalOf: storageRefusal,
      checks: {
        authority: (ctx) =>
          mapped(async () => {
            await authority(ctx);
          }),
      },
    }),
    owners: mountRecord(OPS_OUTREACH_OWNERS, () => mapped(async () => crm.owners()), {
      refusalOf: storageRefusal,
      checks: {
        authority: (ctx) =>
          mapped(async () => {
            await authority(ctx);
          }),
      },
    }),
    publicSettings: mountRecord(OPS_OUTREACH_PUBLIC_SETTINGS, () => mapped(() => settingsBook(publicSettings).get()), storageRefusal),
    setPublicSettings: staffWrite
      .input(outreachPublicSettingsSetInputSchema)
      .output(outreachPublicSettingsSchema)
      .mutation(async ({ input, ctx }) => {
        try {
          return await mapped(() =>
            settingsBook(publicSettings).set({
              changes: publicChangesOf(input),
              expectedRevision: input.expectedRevision,
              by: ctx.principal!.userId,
              reason: input.reason,
              at: new Date().toISOString(),
            }),
          );
        } catch (err) {
          if (err instanceof PublicSettingsStaleError) {
            throw new TRPCError({
              code: 'CONFLICT',
              message: 'ops.public_settings_revision_stale' satisfies OutreachPublicErrorCode,
              cause: err,
            });
          }
          throw err;
        }
      }),
  });
}
