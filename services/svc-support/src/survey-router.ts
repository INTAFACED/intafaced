import { TRPCError } from '@trpc/server';
import type { SupportSurveyConfigureInput } from '@intafaced/contracts';
import {
  SUPPORT_SURVEY_EMAIL_DELIVERY,
  supportSurveyConfigureInputSchema,
  supportSurveyListViewSchema,
  supportSurveyViewSchema,
} from '@intafaced/contracts/support-survey';
import { scopedProcedure } from '@intafaced/contracts/trpc';
import {
  SurveyCapError,
  SurveyIdConflictError,
  SurveyNotFoundError,
  SurveyStaleError,
  surveyKey,
  type SurveyBook,
} from './survey-settings.js';
import {
  consumeSupportApproval,
  supportActionPayloadHash,
  unwiredApprovalConsumer,
  type ActionApprovalConsumer,
} from './action-approval-consume.js';
import { requireSupportOps, type SupportService } from './support-service.js';
import { userCopy } from './user-copy.js';

export const SURVEY_CONFIGURE_ACTION = 'support.survey.configure' as const;

export function surveyConfigurePayloadHash(input: SupportSurveyConfigureInput): string {
  return supportActionPayloadHash(SURVEY_CONFIGURE_ACTION, {
    surveyId: input.surveyId ?? 'new',
    newSurveyId: input.newSurveyId ?? '',
    expectedRevision: String(input.expectedRevision),
    config: JSON.stringify(input.config),
    reason: input.reason,
  });
}

export function surveyProcedures(
  book: SurveyBook,
  support: Pick<SupportService, 'listStaff'>,
  approvals: ActionApprovalConsumer = unwiredApprovalConsumer(),
) {
  return {
    surveys: scopedProcedure('support:ops')
      .output(supportSurveyListViewSchema)
      .query(async ({ ctx }) => {
        requireSupportOps(ctx.principal!);
        return { ...(await book.list()), emailDelivery: SUPPORT_SURVEY_EMAIL_DELIVERY };
      }),

    configureSurvey: scopedProcedure('support:ops')
      .input(supportSurveyConfigureInputSchema)
      .output(supportSurveyViewSchema)
      .mutation(async ({ ctx, input }) => {
        requireSupportOps(ctx.principal!);
        const actorId = ctx.principal!.userId;
        const actor = (await support.listStaff()).find((member) => member.userId === actorId);
        if (actor?.role !== 'lead') throw new TRPCError({ code: 'FORBIDDEN', message: userCopy('support.not_lead') });
        const approval = await consumeSupportApproval(approvals, {
          input,
          actionType: SURVEY_CONFIGURE_ACTION,
          payloadHash: surveyConfigurePayloadHash(input),
          requestId: surveyKey(input.surveyId ?? input.newSurveyId ?? 'new', input.expectedRevision + 1),
          actorId,
        });
        try {
          const survey = await book.configure({ ...input, by: actorId, approval, at: new Date().toISOString() });
          return { ...survey, emailDelivery: SUPPORT_SURVEY_EMAIL_DELIVERY };
        } catch (err) {
          if (err instanceof SurveyCapError) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: userCopy(err.code), cause: err });
          if (err instanceof SurveyIdConflictError) throw new TRPCError({ code: 'CONFLICT', message: userCopy(err.code), cause: err });
          if (err instanceof SurveyStaleError) throw new TRPCError({ code: 'CONFLICT', message: userCopy(err.code), cause: err });
          if (err instanceof SurveyNotFoundError) throw new TRPCError({ code: 'NOT_FOUND', message: userCopy(err.code), cause: err });
          throw err;
        }
      }),
  };
}
