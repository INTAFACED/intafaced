import { TRPCError } from '@trpc/server';
import {
  supportHelpCentreChangeListSchema,
  supportHelpCentreChangesInputSchema,
  supportHelpCentreLanguageInputSchema,
  supportHelpCentreLanguageSchema,
  supportHelpCentreSchema,
  supportHelpCentreSetInputSchema,
  supportHelpCentreTranslationSchema,
  supportHelpCentreTranslationSetInputSchema,
  SUPPORT_HELP_CENTRE_REVISION_STALE,
  SUPPORT_HELP_CENTRE_SETTING_INVALID,
  SUPPORT_LANGUAGES_UNSET,
  SUPPORT_HELP_CENTRE_LIST_LIMIT_UNSET,
  SUPPORT_HELP_CENTRE_IDEMPOTENCY_CONFLICT,
  SUPPORT_HELP_CENTRE_OFF,
  supportHelpCentreSetKey,
  supportHelpCentreTranslationKey,
} from '@intafaced/contracts/support-help-centre';
import {
  SUPPORT_HELP_CENTRE_SET_ACTION,
  SUPPORT_HELP_CENTRE_TRANSLATION_SET_ACTION,
  supportHelpCentreSetPayloadHash,
  supportHelpCentreTranslationSetPayloadHash,
} from '@intafaced/contracts/support-settings-approval';
import { publicProcedure, scopedProcedure } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { SUPPORT_DESK_HELP_CENTRE_TRANSLATIONS, SUPPORT_HELP_CENTRE } from '@intafaced/contracts/support-desk-settings-procedures';
import type { Principal } from '@intafaced/auth';
import { consumeSupportApproval, unwiredApprovalConsumer, type ActionApprovalConsumer } from './action-approval-consume.js';
import {
  HelpCentreConflictError,
  HelpCentreInvalidError,
  HelpCentreLanguagesUnsetError,
  HelpCentreLimitUnsetError,
  HelpCentreNotFoundError,
  HelpCentreStaleError,
  helpCentreChangesOf,
  type HelpCentreBook,
} from './help-centre.js';
import { supportRefusal } from './record-refusal.js';
import { kbViewerOf, requireSupportOps, type SupportService } from './support-service.js';
import { userCopy } from './user-copy.js';

/**
 * `helpCentre` is the public read (SP-help-centre-03): a signed-out visitor reads it, and a blank switch is `null`,
 * not on and not off. `setHelpCentre` and `setHelpCentreTranslation` are lead writes consuming a second-person
 * identity action approval (until `support:admin` exists). `helpCentreLanguage` refuses `support.languages_unset` when
 * a reader names a language and the owner has offered none.
 */
export function helpCentreProcedures(
  book: HelpCentreBook,
  support: Pick<SupportService, 'listStaff'>,
  approvals: ActionApprovalConsumer = unwiredApprovalConsumer(),
) {
  return {
    helpCentre: mountRecord(SUPPORT_HELP_CENTRE, () => book.get(), supportRefusal),

    setHelpCentre: scopedProcedure('support:ops')
      .input(supportHelpCentreSetInputSchema)
      .output(supportHelpCentreSchema)
      .mutation(async ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        const actorId = ctx.principal.userId;
        await requireLead(support, actorId);
        const approval = await consumeSupportApproval(approvals, {
          input,
          actionType: SUPPORT_HELP_CENTRE_SET_ACTION,
          payloadHash: supportHelpCentreSetPayloadHash(input),
          requestId: supportHelpCentreSetKey(input.expectedRevision),
          actorId,
        });
        try {
          return await book.set({
            changes: helpCentreChangesOf(input),
            expectedRevision: input.expectedRevision,
            by: actorId,
            reason: input.reason,
            at: new Date().toISOString(),
            approval,
          });
        } catch (err) {
          throw mapHelpCentre(err);
        }
      }),

    helpCentreLanguage: publicProcedure
      .input(supportHelpCentreLanguageInputSchema)
      .output(supportHelpCentreLanguageSchema)
      .query(async ({ ctx, input }) => {
        try {
          return await book.language({ ...input, viewer: kbViewerOf(ctx.principal) });
        } catch (err) {
          throw mapHelpCentre(err);
        }
      }),

    setHelpCentreTranslation: scopedProcedure('support:ops')
      .input(supportHelpCentreTranslationSetInputSchema)
      .output(supportHelpCentreTranslationSchema)
      .mutation(async ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        const actorId = ctx.principal.userId;
        await requireLead(support, actorId);
        const approval = await consumeSupportApproval(approvals, {
          input,
          actionType: SUPPORT_HELP_CENTRE_TRANSLATION_SET_ACTION,
          payloadHash: supportHelpCentreTranslationSetPayloadHash(input),
          requestId: supportHelpCentreTranslationKey(input),
          actorId,
        });
        try {
          return await book.setTranslation({ ...input, by: actorId, at: new Date().toISOString(), approval });
        } catch (err) {
          throw mapHelpCentre(err);
        }
      }),

    helpCentreTranslations: mountRecord(
      SUPPORT_DESK_HELP_CENTRE_TRANSLATIONS,
      async ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        try {
          return await book.listTranslations(input.limit);
        } catch (err) {
          throw mapHelpCentre(err);
        }
      },
      supportRefusal,
    ),

    /** The settings change log, newest first: revision, who, why, when, before and after. A blank page size refuses. */
    helpCentreChanges: scopedProcedure('support:ops')
      .input(supportHelpCentreChangesInputSchema)
      .output(supportHelpCentreChangeListSchema)
      .query(async ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        try {
          return await book.listChanges(input.limit);
        } catch (err) {
          throw mapHelpCentre(err);
        }
      }),
  };
}

/**
 * The publish switch, enforced where the answers are served: once the owner has switched the help centre off, the public
 * answer doors refuse `support.help_centre_off` to every reader but support staff. A blank switch is not "off".
 */
export function helpCentreGate(book: Pick<HelpCentreBook, 'get'>) {
  return async (principal: Pick<Principal, 'scopes'> | null | undefined): Promise<void> => {
    if (kbViewerOf(principal).staff) return;
    if ((await book.get()).published === false) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: SUPPORT_HELP_CENTRE_OFF });
  };
}

export async function requireLead(support: Pick<SupportService, 'listStaff'>, actorId: string): Promise<void> {
  const actor = (await support.listStaff()).find((member) => member.userId === actorId);
  if (actor?.role !== 'lead') {
    throw new TRPCError({ code: 'FORBIDDEN', message: userCopy('support.not_lead') });
  }
}

function mapHelpCentre(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof HelpCentreStaleError) {
    return new TRPCError({ code: 'CONFLICT', message: SUPPORT_HELP_CENTRE_REVISION_STALE, cause: err });
  }
  if (err instanceof HelpCentreConflictError) {
    return new TRPCError({ code: 'CONFLICT', message: SUPPORT_HELP_CENTRE_IDEMPOTENCY_CONFLICT, cause: err });
  }
  if (err instanceof HelpCentreInvalidError) {
    return new TRPCError({ code: 'BAD_REQUEST', message: SUPPORT_HELP_CENTRE_SETTING_INVALID, cause: err });
  }
  if (err instanceof HelpCentreLanguagesUnsetError) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: SUPPORT_LANGUAGES_UNSET, cause: err });
  }
  if (err instanceof HelpCentreLimitUnsetError) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: SUPPORT_HELP_CENTRE_LIST_LIMIT_UNSET, cause: err });
  }
  if (err instanceof HelpCentreNotFoundError) {
    return new TRPCError({ code: 'NOT_FOUND', message: 'support.not_found', cause: err });
  }
  throw err;
}
