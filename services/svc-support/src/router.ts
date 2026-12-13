import { routingProcedures } from './desk-routing-router.js';
import type { DeskRouting } from './desk-routing.js';
import { TRPCError } from '@trpc/server';
import { AuthError } from '@intafaced/auth';
import { WithdrawalFreezes } from './withdrawal-freeze.js';
import { withdrawalFreezeProcedures } from './withdrawal-freeze-router.js';
import { AccountFreezes } from './account-freeze.js';
import { accountFreezeProcedures } from './account-freeze-router.js';
import { MemoryLinkBook, TicketLinks } from './ticket-links.js';
import { ticketLinkProcedures } from './ticket-links-router.js';
import { guestProcedures } from './guest-router.js';
import { chatProcedures } from './chat-router.js';
import type { SupportChat } from './chat.js';
import { officialChannelProcedures } from './official-channels.js';
import type { OfficialChannelList } from '@intafaced/contracts';
import { safetyRouter } from './safety-router.js';
import { MemorySafetyBook, SafetyCases } from './safety-cases.js';
import type { GuestRequests } from './guest-requests.js';
import { z } from 'zod';
import type { SupportAttachment } from '@intafaced/contracts';
import {
  SUPPORT_CATEGORY_UNKNOWN,
  SUPPORT_CATEGORY_GUIDED,
  SUPPORT_GUIDED_CATEGORIES,
  supportTicketCategorySchema,
  kbAudienceChangesInputSchema,
  supportKbAudienceChangeListSchema,
  supportTicketSchema,
  supportViewDeleteInputSchema,
  supportViewSchema,
} from '@intafaced/contracts/support';
import { supportAttachmentIdInputSchema, supportAttachmentSchema } from '@intafaced/contracts/support-attachments';
import { publicProcedure, router, scopedProcedure } from '@intafaced/contracts/trpc';
import { MemoryContactBook, type ContactBook } from './contact-channels.js';
import { contactProcedures } from './contact-router.js';
import type { AttachmentMeta } from './store.js';
import { attachmentProcedures } from './attachment-router.js';
import { MemoryAttachmentSettingsBook, type AttachmentSettingsBook } from './attachment-settings.js';
import { MemorySurveyBook, type SurveyBook } from './survey-settings.js';
import { surveyProcedures } from './survey-router.js';
import { MemoryHelpCentreBook, type HelpCentreBook } from './help-centre.js';
import { helpCentreGate, helpCentreProcedures } from './help-centre-router.js';
import { MemoryFormsStore, RequestFormError, RequestForms } from './request-forms.js';
import { DeskMacros, MemoryMacroBook } from './desk-macros.js';
import { macroProcedures } from './desk-macros-router.js';
import { MemoryCheckBook, VerificationChecks } from './verification-checks.js';
import { verificationCheckProcedures } from './verification-checks-router.js';
import { MemoryReadGrantBook, ReadGrants } from './read-grants.js';
import { mapRequestForm, requestFormProcedures } from './request-forms-router.js';
import { MemoryKbLibraryBook, type KbLibraryBook } from './kb-library.js';
import { kbLibraryProcedures } from './kb-library-router.js';
import { kbReviewProcedures } from './kb-review-router.js';
import { kbSegmentProcedures } from './kb-segment-router.js';
import { KbAuthoring } from './kb-authoring.js';
import { MemoryKbReviewBook } from './kb-review.js';
import { MemorySupportStore } from './store.js';
import { kbFeedbackProcedures } from './kb-feedback-router.js';
import { consumeSupportApproval, unwiredApprovalConsumer, type ActionApprovalConsumer } from './action-approval-consume.js';
import {
  SUPPORT_RESPONSE_TARGETS_SAVE_ACTION,
  supportResponseTargetsSavePayloadHash,
} from '@intafaced/contracts/support-settings-approval';
import { describeSupportDeskPolicy } from './desk-policy.js';
import { describeKbPolicy } from './kb-policy.js';
import { SupportError, SupportService, kbViewerOf, requireSupportOps } from './support-service.js';
import type { TicketKbLoopObserver } from './ticket-kb-loop-observation.js';
import { ticketOrderReadSchema } from './ticket-order.js';
import { userCopy } from './user-copy.js';
import { supportRefusal, supportTrpcError } from './record-refusal.js';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  SUPPORT_DESK_ACCOUNT_STATE,
  SUPPORT_DESK_ASSIGN,
  SUPPORT_DESK_BULK_POLICY,
  SUPPORT_DESK_BULK_UPDATE,
  SUPPORT_DESK_CASE_FILE,
  SUPPORT_DESK_CLAIM,
  SUPPORT_DESK_CLAIM_NEXT,
  SUPPORT_DESK_ESCALATE,
  SUPPORT_DESK_GROUPS_ADD_MEMBER,
  SUPPORT_DESK_GROUPS_LIST,
  SUPPORT_DESK_GROUPS_REMOVE_MEMBER,
  SUPPORT_DESK_GROUPS_SAVE,
  SUPPORT_DESK_INTERNAL_NOTE,
  SUPPORT_DESK_LIST_KB,
  SUPPORT_DESK_MERGE,
  SUPPORT_DESK_PREVIEW_MERGE,
  SUPPORT_DESK_PROPERTY_CHANGES,
  SUPPORT_DESK_PUBLISH_KB,
  SUPPORT_DESK_RATING,
  SUPPORT_DESK_RATING_SUMMARY,
  SUPPORT_DESK_SCOPE,
  SUPPORT_DESK_SET_KB_AUDIENCE,
  SUPPORT_DESK_SET_PROPERTIES,
  SUPPORT_DESK_SET_STATUS,
  SUPPORT_DESK_STAFF_LIST,
  SUPPORT_DESK_STAFF_POLICY,
  SUPPORT_DESK_STAFF_SET_AVAILABILITY,
  SUPPORT_DESK_TICKET_LIFECYCLE,
  SUPPORT_DESK_TICKET_PROPERTIES,
  SUPPORT_DESK_UNCLAIM,
  SUPPORT_DESK_UNPUBLISH_KB,
  SUPPORT_DESK_VIEWS_COUNTS,
} from '@intafaced/contracts/support-desk-procedures';
import {
  SUPPORT_ATTACH,
  SUPPORT_ATTACHMENT_DOWNLOAD,
  SUPPORT_CATEGORIES,
  SUPPORT_CLOSE,
  SUPPORT_COMMENT,
  SUPPORT_CREATE,
  SUPPORT_CREATED_BY_REQUEST,
  SUPPORT_EVENTS,
  SUPPORT_GET,
  SUPPORT_GET_KB,
  SUPPORT_KB_FEEDBACK,
  SUPPORT_KB_RELATED,
  SUPPORT_LIST_COMMENTS,
  SUPPORT_REQUEST_TEAM,
  SUPPORT_LIST_MINE,
  SUPPORT_MY_TICKET_PROPERTIES,
  SUPPORT_RATE,
  SUPPORT_RATED_MINE,
  SUPPORT_RATING,
  SUPPORT_SEARCH_KB,
  SUPPORT_TICKET_ATTACHMENTS,
} from '@intafaced/contracts/support-customer-procedures';
import { SUPPORT_DESK_ATTACH_OPS, SUPPORT_DESK_ATTACHMENT_DOWNLOAD_OPS } from '@intafaced/contracts/support-desk-settings-procedures';
import { responseTargetKey, SLA_POLICY_STALE, SLA_TARGETS_UNSET } from './response-targets.js';
import { queueEntrySchema } from '@intafaced/contracts/support-call-schemas';
import { SUPPORT_LIST_QUEUE } from '@intafaced/contracts/support-list-queue-procedures';
import { SUPPORT_VIEWS_LIST } from '@intafaced/contracts/support-views-list-procedures';
import { SUPPORT_TICKET_CHARTS_LOOKUP } from '@intafaced/contracts/support-ticket-charts-lookup-procedures';
import { SUPPORT_VIEWS_SAVE } from '@intafaced/contracts/support-views-save-procedures';
import { SUPPORT_AWAITING_MINE } from '@intafaced/contracts/support-awaiting-mine-procedures';

function principalOf<P>(principal: P | null | undefined): P {
  if (!principal) throw new TRPCError({ code: 'UNAUTHORIZED', message: userCopy('scope.denied') });
  return principal;
}

const responseTargetPolicySchema = z.object({
  firstReplyMinutes: z.number().int().positive().nullable(),
  active: z.boolean(),
  revision: z.number().int().nonnegative(),
  updatedAt: z.string().datetime().nullable(),
});

export function mapError(err: unknown): never {
  if (err instanceof SupportError) throw supportTrpcError(err);
  if (err instanceof AuthError) throw new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
  throw err;
}

export type DeskScopeReader = Pick<SupportService, 'deskIsRestricted' | 'listAllTicketsInScope'>;

const TEAM_ROWS_MAX = 500;

function attachmentWire(meta: AttachmentMeta): SupportAttachment {
  const { id, ticketId, ownerId, name = null, contentType, byteLength, scanState, uploadedBy, createdAt } = meta;
  return { id, ticketId, ownerId, name, contentType, byteLength, scanState, uploadedBy, createdAt };
}

const inlineSchema1 = z
  .object({
    limit: z.number().int().positive().max(500).optional(),
    filter: z.unknown().optional(),
    sort: z.unknown().nullable().optional(),
    q: z.string().max(200).optional(),
  })
  .optional();
const inlineSchema2 = z.array(supportTicketSchema);
const inlineSchema3 = z.object({ ticketId: z.string().guid(), orderId: z.string().guid() }).strict();
const inlineSchema4 = z.object({
  firstReplyMinutes: z.number().int().min(1).max(525_600).nullable().optional(),
  active: z.boolean().optional(),
  expectedRevision: z.number().int().nonnegative(),
  reason: z.string().trim().min(1).max(500),
  approvalId: z.string().max(128).nullish(),
  operationId: z.string().max(128).nullish(),
});
const inlineSchema5 = z.object({
  act: z.enum(['complete_withdrawal', 'unfreeze_account', 'move_money']),
  ticketId: z.string().guid().optional(),
});
const inlineSchema6 = z.object({
  asOf: z.string(),
  total: z.number().int(),
  open: z.number().int(),
  pending: z.number().int(),
  onHold: z.number().int(),
  resolved: z.number().int(),
  closed: z.number().int(),
  unassigned: z.number().int(),
  claimed: z.number().int(),
});
const inlineSchema7 = z.object({
  userId: z.string().guid(),
  role: z.enum(['agent', 'lead']),
  idempotencyKey: z.string().min(8).max(200),
});
const inlineSchema8 = z.object({ ticketId: z.string().guid(), groupId: z.string().guid().nullable() });
const inlineSchema9 = z.object({ ticketId: z.string(), groupId: z.string().nullable() });

export function createSupportRouter(
  support: SupportService,
  loop?: TicketKbLoopObserver,
  internalServiceSecret?: string | null,
  scope?: DeskScopeReader,
  contact: ContactBook = new MemoryContactBook(),
  attachmentSettings: AttachmentSettingsBook = new MemoryAttachmentSettingsBook(),
  surveys: SurveyBook = new MemorySurveyBook(),
  surveyApprovals: ActionApprovalConsumer = unwiredApprovalConsumer(),
  helpCentre: HelpCentreBook = new MemoryHelpCentreBook(),
  kbLibrary: KbLibraryBook = new MemoryKbLibraryBook(),
  forms: RequestForms = new RequestForms(new MemoryFormsStore(), { forms: null, fields: null }),
  macros: DeskMacros = new DeskMacros(new MemoryMacroBook(), support, null),
  kbAuthoring: KbAuthoring = new KbAuthoring(new MemorySupportStore(), new MemoryKbReviewBook()),
  guests?: GuestRequests,
  kbSegmentCap: number | null = null,
  checks: VerificationChecks = new VerificationChecks(new MemoryCheckBook(), support, null),
  officialChannels: OfficialChannelList | null = null,
  safety: SafetyCases = new SafetyCases(new MemorySafetyBook(), support, null),
  chat?: SupportChat,
  routing?: DeskRouting,
  freezes: WithdrawalFreezes = new WithdrawalFreezes(support, null),
  links: TicketLinks = new TicketLinks(new MemoryLinkBook(), support, null, null),
  reads: ReadGrants = new ReadGrants({ book: new MemoryReadGrantBook(), support, linkedWithdrawals: async () => [] }),
  accountFreezes: AccountFreezes = new AccountFreezes(support, null),
) {
  const helpCentreOpen = helpCentreGate(helpCentre);
  return router({
    ...chatProcedures(chat, mapError),
    ...withdrawalFreezeProcedures(freezes, mapError),
    ...accountFreezeProcedures(accountFreezes),
    ...macroProcedures(macros, support, surveyApprovals),
    ...(routing ? routingProcedures(routing, support) : {}),
    ...contactProcedures(contact, support, surveyApprovals),
    ...attachmentProcedures(attachmentSettings, support, surveyApprovals),
    ...surveyProcedures(surveys, support, surveyApprovals),
    ...helpCentreProcedures(helpCentre, support, surveyApprovals),
    ...requestFormProcedures(forms, support, surveyApprovals),
    ...kbFeedbackProcedures(support, mapError, helpCentreOpen),
    ...kbLibraryProcedures(kbLibrary, support, helpCentreOpen, mapError),
    ...kbReviewProcedures(kbAuthoring, kbLibrary),
    ...guestProcedures(guests, mapError),
    ...kbSegmentProcedures(kbSegmentCap),
    ...verificationCheckProcedures(checks, reads),
    ...ticketLinkProcedures(links, mapError),
    ...officialChannelProcedures(officialChannels),
    safety: safetyRouter(safety),

    deskPolicy: publicProcedure.query(() => describeSupportDeskPolicy(internalServiceSecret ?? null)),

    kbPolicy: publicProcedure.query(() => describeKbPolicy()),

    categories: mountRecord(
      SUPPORT_CATEGORIES,
      async () => {
        return await support.categories();
      },
      supportRefusal,
    ),

    create: mountRecord(
      SUPPORT_CREATE,
      async ({ ctx, input: wire }) => {
        const category = supportTicketCategorySchema.safeParse(wire.category);
        if (!category.success)
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: userCopy(SUPPORT_CATEGORY_UNKNOWN),
            cause: Object.assign(new Error(SUPPORT_CATEGORY_UNKNOWN), { code: SUPPORT_CATEGORY_UNKNOWN }),
          });
        if ((SUPPORT_GUIDED_CATEGORIES as readonly string[]).includes(category.data))
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: userCopy(SUPPORT_CATEGORY_GUIDED),
            cause: Object.assign(new Error(SUPPORT_CATEGORY_GUIDED), { code: SUPPORT_CATEGORY_GUIDED }),
          });
        const input = { ...wire, category: category.data };
        const userId = ctx.principal!.userId;
        let checked: Awaited<ReturnType<RequestForms['check']>> | null = null;
        if (input.form) {
          try {
            checked = await forms.check(input.form);
          } catch (err) {
            if (!(err instanceof RequestFormError)) throw err;
            const prior = input.clientRequestId ? await support.createdByRequest({ userId, clientRequestId: input.clientRequestId }) : null;
            if (!prior) throw mapRequestForm(err);
          }
        }
        const { form: _form, ...ticketInput } = input;
        const ticket = await support.createTicket({ userId, ...ticketInput });
        if (checked) await forms.record(ticket.id, checked);
        loop?.markTicketCreateSuccess();
        return ticket;
      },
      supportRefusal,
    ),

    awaitingMine: mountRecord(
      SUPPORT_AWAITING_MINE,
      async ({ ctx }) => {
        try {
          return await support.awaitingMine({ userId: ctx.principal!.userId });
        } catch (err) {
          mapError(err);
        }
      },
      supportRefusal,
    ),

    listMine: mountRecord(
      SUPPORT_LIST_MINE,
      async ({ ctx, input }) => {
        return await support.listMyTickets({ userId: ctx.principal!.userId, limit: input?.limit });
      },
      supportRefusal,
    ),

    createdByRequest: mountRecord(
      SUPPORT_CREATED_BY_REQUEST,
      async ({ ctx, input }) => {
        return await support.createdByRequest({ userId: ctx.principal!.userId, clientRequestId: input.clientRequestId });
      },
      supportRefusal,
    ),

    ratedMine: mountRecord(
      SUPPORT_RATED_MINE,
      async ({ ctx }) => {
        return await support.ratedTicketIds(ctx.principal!.userId);
      },
      supportRefusal,
    ),

    listAll: scopedProcedure('support:ops')
      .input(inlineSchema1)
      .output(inlineSchema2)
      .query(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          const asked = input?.filter !== undefined || (input?.sort !== undefined && input.sort !== null) || Boolean(input?.q?.trim());
          if (!asked) {
            if (scope && (await scope.deskIsRestricted())) {
              return await scope.listAllTicketsInScope({ limit: input?.limit, viewerId: ctx.principal!.userId });
            }
            return await support.listAllTickets({ limit: input?.limit });
          }
          const query = { limit: input?.limit, filter: input?.filter, sort: input?.sort, q: input?.q };
          if (scope && (await scope.deskIsRestricted())) {
            return await scope.listAllTicketsInScope({ ...query, viewerId: ctx.principal!.userId });
          }
          return await support.listAllTickets(query);
        } catch (err) {
          mapError(err);
        }
      }),

    get: mountRecord(
      SUPPORT_GET,
      async ({ ctx, input }) => {
        const asOperator = ctx.principal!.scopes.includes('support:ops');
        return await support.getTicket({
          userId: ctx.principal!.userId,
          ticketId: input.ticketId,
          asOperator,
        });
      },
      supportRefusal,
    ),

    comment: mountRecord(
      SUPPORT_COMMENT,
      ({ ctx, input }) => {
        const asOperator = ctx.principal.scopes.includes('support:ops');
        return support.comment({
          userId: ctx.principal.userId,
          ticketId: input.ticketId,
          body: input.body,
          asOperator,
          ...(input.clientRequestId !== undefined ? { clientRequestId: input.clientRequestId } : {}),
          ...(input.expectedSequence !== undefined ? { expectedSequence: input.expectedSequence } : {}),
        });
      },
      supportRefusal,
    ),

    addInternalNote: mountRecord(
      SUPPORT_DESK_INTERNAL_NOTE,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.addInternalNote({
          userId: ctx.principal.userId,
          ticketId: input.ticketId,
          body: input.body,
          clientRequestId: input.clientRequestId,
        });
      },
      supportRefusal,
    ),

    listComments: mountRecord(
      SUPPORT_LIST_COMMENTS,
      async ({ ctx, input }) => {
        const asOperator = ctx.principal!.scopes.includes('support:ops');
        return await support.listComments({
          userId: ctx.principal!.userId,
          ticketId: input.ticketId,
          asOperator,
          limit: input.limit,
        });
      },
      supportRefusal,
    ),

    setStatus: mountRecord(
      SUPPORT_DESK_SET_STATUS,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.setStatus({
          operatorId: ctx.principal.userId,
          ticketId: input.ticketId,
          status: input.status,
          note: input.note,
          ...(input.expectedSequence !== undefined ? { expectedSequence: input.expectedSequence } : {}),
        });
      },
      supportRefusal,
    ),

    events: mountRecord(
      SUPPORT_EVENTS,
      async ({ ctx, input }) => {
        return await support.listTicketEvents({
          userId: ctx.principal!.userId,
          ticketId: input.ticketId,
          asOperator: ctx.principal!.scopes.includes('support:ops'),
          limit: input.limit,
        });
      },
      supportRefusal,
    ),

    ticketOrder: scopedProcedure('support:ops')
      .input(inlineSchema3)
      .output(ticketOrderReadSchema)
      .query(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await support.readTicketOrder({
            operatorId: ctx.principal!.userId,
            ticketId: input.ticketId,
            orderId: input.orderId,
          });
        } catch (err) {
          mapError(err);
        }
      }),

    accountState: mountRecord(
      SUPPORT_DESK_ACCOUNT_STATE,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.readAccountState({ operatorId: ctx.principal.userId, ticketId: input.ticketId });
      },
      supportRefusal,
    ),

    ticketChartsLookup: mountRecord(
      SUPPORT_TICKET_CHARTS_LOOKUP,
      async ({ ctx, input }) => {
        try {
          const principal = principalOf(ctx.principal);
          requireSupportOps(principal);
          return await support.readChartsLookup({ operatorId: principal.userId, ticketId: input.ticketId });
        } catch (err) {
          mapError(err);
        }
      },
      supportRefusal,
    ),

    escalate: mountRecord(
      SUPPORT_DESK_ESCALATE,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.escalate({ operatorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    caseFile: mountRecord(
      SUPPORT_DESK_CASE_FILE,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.getCaseFile({ operatorId: ctx.principal.userId, ticketId: input.ticketId });
      },
      supportRefusal,
    ),

    listKb: mountRecord(
      SUPPORT_DESK_LIST_KB,
      async ({ ctx, input }) => {
        await helpCentreOpen(ctx.principal);
        return support.listKb({ limit: input?.limit, viewer: kbViewerOf(ctx.principal) });
      },
      supportRefusal,
    ),

    searchKb: mountRecord(
      SUPPORT_SEARCH_KB,
      async ({ ctx, input }) => {
        await helpCentreOpen(ctx.principal);
        const found = await support.searchKb(input?.q ?? '', { limit: input?.limit, viewer: kbViewerOf(ctx.principal) });
        if (found.length > 0) loop?.markKbSearchSuccess();
        return found;
      },
      supportRefusal,
    ),

    getKb: mountRecord(
      SUPPORT_GET_KB,
      async ({ ctx, input }) => {
        await helpCentreOpen(ctx.principal);
        const article = await support.getKbArticle({ id: input.id, version: input.version }, { viewer: kbViewerOf(ctx.principal) });
        if (article) loop?.markKbGetSuccess();
        return article;
      },
      supportRefusal,
    ),

    publishKb: mountRecord(
      SUPPORT_DESK_PUBLISH_KB,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.publishKb(input);
      },
      supportRefusal,
    ),

    setKbAudience: mountRecord(
      SUPPORT_DESK_SET_KB_AUDIENCE,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.setKbAudience({ operatorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    kbAudienceChanges: scopedProcedure('support:ops')
      .input(kbAudienceChangesInputSchema)
      .output(supportKbAudienceChangeListSchema)
      .query(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await support.listKbAudienceChanges(input.id);
        } catch (err) {
          mapError(err);
        }
      }),

    unpublishKb: mountRecord(
      SUPPORT_DESK_UNPUBLISH_KB,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.unpublishKb(input);
      },
      supportRefusal,
    ),

    listQueue: mountRecord(
      SUPPORT_LIST_QUEUE,
      async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          const asked = input?.filter !== undefined || (input?.sort !== undefined && input.sort !== null) || Boolean(input?.q?.trim());
          const q = asked
            ? await support.listOperatorQueue({
                limit: input?.limit,
                ...(input?.label !== undefined ? { label: input.label } : {}),
                filter: input?.filter,
                sort: input?.sort,
                q: input?.q,
                ...(scope && (await scope.deskIsRestricted()) ? { viewerId: ctx.principal!.userId } : {}),
              })
            : input?.label
              ? await support.listOperatorQueue({
                  limit: input.limit,
                  label: input.label,
                  viewerId: scope && (await scope.deskIsRestricted()) ? ctx.principal!.userId : undefined,
                })
              : scope && (await scope.deskIsRestricted())
                ? await support.listOperatorQueue({ limit: input?.limit, viewerId: ctx.principal!.userId })
                : await support.listOperatorQueue({ limit: input?.limit });
          if (q.status === 'empty') return q;
          return { status: 'ok' as const, entries: [...q.entries] };
        } catch (err) {
          mapError(err);
        }
      },
      supportRefusal,
    ),

    responseTargets: scopedProcedure('support:ops')
      .output(responseTargetPolicySchema)
      .query(async ({ ctx }) => {
        requireSupportOps(principalOf(ctx.principal));
        return support.responseTargets();
      }),

    responseTargetsSave: scopedProcedure('support:ops')
      .input(inlineSchema4)
      .output(responseTargetPolicySchema)
      .mutation(async ({ ctx, input }) => {
        const principal = principalOf(ctx.principal);
        requireSupportOps(principal);
        const actor = (await support.listStaff()).find((member) => member.userId === principal.userId);
        if (actor?.role !== 'lead') throw new TRPCError({ code: 'FORBIDDEN', message: userCopy('support.not_lead') });
        const approval = await consumeSupportApproval(surveyApprovals, {
          input,
          actionType: SUPPORT_RESPONSE_TARGETS_SAVE_ACTION,
          payloadHash: supportResponseTargetsSavePayloadHash(input),
          requestId: responseTargetKey(input.expectedRevision),
          actorId: principal.userId,
        });
        try {
          return await support.saveResponseTargets({ actorId: principal.userId, ...input, approval });
        } catch (err) {
          if (err instanceof SupportError && err.code === 'support.not_lead')
            throw new TRPCError({ code: 'FORBIDDEN', message: userCopy('support.not_lead') });
          if (err instanceof SupportError && err.code === SLA_POLICY_STALE)
            throw new TRPCError({ code: 'CONFLICT', message: SLA_POLICY_STALE });
          if (err instanceof SupportError && err.code === SLA_TARGETS_UNSET)
            throw new TRPCError({ code: 'PRECONDITION_FAILED', message: SLA_TARGETS_UNSET });
          mapError(err);
        }
      }),

    next: scopedProcedure('support:ops')
      .output(queueEntrySchema.nullable())
      .query(async ({ ctx }) => {
        requireSupportOps(ctx.principal!);
        return support.peekNext(ctx.principal!.userId);
      }),

    settle: scopedProcedure('support:ops')
      .input(inlineSchema5)
      .mutation(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await support.attemptSettlement({
            operatorId: ctx.principal!.userId,
            act: input.act,
            ticketId: input.ticketId,
          });
        } catch (err) {
          mapError(err);
        }
      }),

    close: mountRecord(
      SUPPORT_CLOSE,
      async ({ ctx, input }) => {
        return await support.close({ userId: ctx.principal!.userId, ...input });
      },
      supportRefusal,
    ),

    rate: mountRecord(
      SUPPORT_RATE,
      async ({ ctx, input }) => {
        return await support.rate({ userId: ctx.principal!.userId, ...input });
      },
      supportRefusal,
    ),

    rating: mountRecord(
      SUPPORT_RATING,
      async ({ ctx, input }) => {
        return await support.rating({ userId: ctx.principal!.userId, ticketId: input.ticketId, asOperator: false });
      },
      supportRefusal,
    ),

    ratingOps: mountRecord(
      SUPPORT_DESK_RATING,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.rating({ userId: ctx.principal.userId, ticketId: input.ticketId, asOperator: true });
      },
      supportRefusal,
    ),

    ratingSummary: mountRecord(
      SUPPORT_DESK_RATING_SUMMARY,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.ratingSummary({ viewerId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    attach: mountRecord(
      SUPPORT_ATTACH,
      async ({ ctx, input }) => {
        return attachmentWire(await support.attach({ userId: ctx.principal!.userId, ...input }));
      },
      supportRefusal,
    ),

    attachOps: mountRecord(
      SUPPORT_DESK_ATTACH_OPS,
      async ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return attachmentWire(await support.attachAsOperator({ operatorId: ctx.principal.userId, ...input }));
      },
      supportRefusal,
    ),

    attachment: scopedProcedure('support:read')
      .input(supportAttachmentIdInputSchema)
      .output(supportAttachmentSchema)
      .query(async ({ ctx, input }) => {
        try {
          return attachmentWire(
            await support.attachment({ userId: ctx.principal!.userId, attachmentId: input.attachmentId, asOperator: false }),
          );
        } catch (err) {
          mapError(err);
        }
      }),

    attachmentOps: scopedProcedure('support:ops')
      .input(supportAttachmentIdInputSchema)
      .output(supportAttachmentSchema)
      .query(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return attachmentWire(
            await support.attachment({ userId: ctx.principal!.userId, attachmentId: input.attachmentId, asOperator: true }),
          );
        } catch (err) {
          mapError(err);
        }
      }),

    ticketAttachments: mountRecord(
      SUPPORT_TICKET_ATTACHMENTS,
      async ({ ctx, input }) => {
        const asOperator = ctx.principal!.scopes.includes('support:ops');
        const rows = await support.listAttachments({
          userId: ctx.principal!.userId,
          ticketId: input.ticketId,
          asOperator,
          limit: input.limit,
        });
        return rows.map(attachmentWire);
      },
      supportRefusal,
    ),

    attachmentDownload: mountRecord(
      SUPPORT_ATTACHMENT_DOWNLOAD,
      async ({ ctx, input }) => {
        return await support.attachmentDownload({
          userId: ctx.principal!.userId,
          attachmentId: input.attachmentId,
          asOperator: false,
        });
      },
      supportRefusal,
    ),

    attachmentDownloadOps: mountRecord(
      SUPPORT_DESK_ATTACHMENT_DOWNLOAD_OPS,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.attachmentDownload({ userId: ctx.principal.userId, attachmentId: input.attachmentId, asOperator: true });
      },
      supportRefusal,
    ),

    kbFeedback: mountRecord(
      SUPPORT_KB_FEEDBACK,
      async ({ ctx, input }) => {
        await helpCentreOpen(ctx.principal);
        return await support.kbFeedback({ userId: ctx.principal!.userId, ...input, viewer: kbViewerOf(ctx.principal) });
      },
      supportRefusal,
    ),

    kbRelated: mountRecord(
      SUPPORT_KB_RELATED,
      async ({ ctx, input }) => {
        await helpCentreOpen(ctx.principal);
        return await support.kbRelated({ ...input, viewer: kbViewerOf(ctx.principal) });
      },
      supportRefusal,
    ),

    claim: mountRecord(
      SUPPORT_DESK_CLAIM,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.claimForOperator({ operatorId: ctx.principal.userId, ticketId: input.ticketId });
      },
      supportRefusal,
    ),

    claimNext: mountRecord(
      SUPPORT_DESK_CLAIM_NEXT,
      ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return support.claimNext(ctx.principal.userId);
      },
      supportRefusal,
    ),

    queueMetrics: scopedProcedure('support:ops')
      .output(inlineSchema6)
      .query(async ({ ctx }) => {
        requireSupportOps(ctx.principal!);
        return support.queueMetrics(ctx.principal!.userId);
      }),

    staffList: mountRecord(
      SUPPORT_DESK_STAFF_LIST,
      ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return support.listStaffDirectory();
      },
      supportRefusal,
    ),

    staffAvailabilityPolicy: mountRecord(
      SUPPORT_DESK_STAFF_POLICY,
      ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return support.staffAvailabilityPolicy();
      },
      supportRefusal,
    ),

    staffSetAvailability: mountRecord(
      SUPPORT_DESK_STAFF_SET_AVAILABILITY,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        const actorId = ctx.principal.userId;
        return support.setStaffAvailability({
          actorId,
          userId: input.userId ?? actorId,
          availability: input.availability as never,
          reason: input.reason,
        });
      },
      supportRefusal,
    ),

    staffHeartbeat: scopedProcedure('support:ops').mutation(async ({ ctx }) => {
      try {
        requireSupportOps(ctx.principal!);
        return await support.staffHeartbeat({ actorId: ctx.principal!.userId });
      } catch (err) {
        mapError(err);
      }
    }),

    staffAppoint: scopedProcedure('support:ops')
      .input(inlineSchema7)
      .mutation(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await support.appointStaff({ actorId: ctx.principal!.userId, ...input });
        } catch (err) {
          mapError(err);
        }
      }),

    ticketLifecycle: mountRecord(
      SUPPORT_DESK_TICKET_LIFECYCLE,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.getTicketLifecycle({ operatorId: ctx.principal.userId, ticketId: input.ticketId });
      },
      supportRefusal,
    ),

    myTicketProperties: mountRecord(
      SUPPORT_MY_TICKET_PROPERTIES,
      async ({ ctx, input }) => {
        return await support.myTicketProperties({ userId: ctx.principal!.userId, ticketId: input.ticketId });
      },
      supportRefusal,
    ),

    requestTeam: mountRecord(
      SUPPORT_REQUEST_TEAM,
      async ({ ctx, input }) => {
        const own = { userId: ctx.principal.userId, ticketId: input.ticketId, limit: TEAM_ROWS_MAX };
        const [comments, events] = await Promise.all([support.listComments(own), support.listTicketEvents(own)]);
        return macros.publicNames([
          ...comments.filter((row) => row.authorRole === 'operator').map((row) => row.authorId),
          ...events
            .filter((row) => row.actorRole === 'operator')
            .map((row) => (row.kind === 'assigned' && row.note?.startsWith('assign:') ? row.note.slice('assign:'.length) : row.actorId)),
        ]);
      },
      supportRefusal,
    ),

    ticketProperties: mountRecord(
      SUPPORT_DESK_TICKET_PROPERTIES,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.getTicketProperties({ operatorId: ctx.principal.userId, ticketId: input.ticketId });
      },
      supportRefusal,
    ),

    propertyChanges: mountRecord(
      SUPPORT_DESK_PROPERTY_CHANGES,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.listTicketPropertyChanges({ operatorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    setProperties: mountRecord(
      SUPPORT_DESK_SET_PROPERTIES,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.setTicketProperties({ operatorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    deskScope: mountRecord(
      SUPPORT_DESK_SCOPE,
      ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return support.deskScopeSummary(ctx.principal.userId);
      },
      supportRefusal,
    ),

    groupsList: mountRecord(
      SUPPORT_DESK_GROUPS_LIST,
      ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return support.listGroups();
      },
      supportRefusal,
    ),

    groupsSave: mountRecord(
      SUPPORT_DESK_GROUPS_SAVE,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.saveGroup({ actorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    groupsAddMember: mountRecord(
      SUPPORT_DESK_GROUPS_ADD_MEMBER,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.addGroupMember({ actorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    groupsRemoveMember: mountRecord(
      SUPPORT_DESK_GROUPS_REMOVE_MEMBER,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.removeGroupMember({ actorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    ticketSetGroup: scopedProcedure('support:ops')
      .input(inlineSchema8)
      .output(inlineSchema9)
      .mutation(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          const placed = await support.setTicketGroup({ actorId: ctx.principal!.userId, ...input });
          if (routing && placed.groupId !== null)
            await routing
              .route(placed.ticketId)
              .catch((err: unknown) => console.error('svc-support: routing after a group change failed', err));
          return placed;
        } catch (err) {
          mapError(err);
        }
      }),

    unclaim: mountRecord(
      SUPPORT_DESK_UNCLAIM,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.unclaim({ operatorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    bulkPolicy: mountRecord(
      SUPPORT_DESK_BULK_POLICY,
      ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return support.bulkPolicy();
      },
      supportRefusal,
    ),

    bulkUpdate: mountRecord(
      SUPPORT_DESK_BULK_UPDATE,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.bulkUpdate({ operatorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    previewMerge: mountRecord(
      SUPPORT_DESK_PREVIEW_MERGE,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.previewMerge({ operatorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    mergeTickets: mountRecord(
      SUPPORT_DESK_MERGE,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.mergeTickets({ operatorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),

    viewsList: mountRecord(
      SUPPORT_VIEWS_LIST,
      async ({ ctx }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await support.listDeskViews(ctx.principal!.userId);
        } catch (err) {
          mapError(err);
        }
      },
      supportRefusal,
    ),

    viewsSave: mountRecord(
      SUPPORT_VIEWS_SAVE,
      async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await support.saveDeskView({ actorId: ctx.principal!.userId, ...input });
        } catch (err) {
          mapError(err);
        }
      },
      supportRefusal,
    ),

    viewsDelete: scopedProcedure('support:ops')
      .input(supportViewDeleteInputSchema)
      .output(supportViewSchema)
      .mutation(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await support.deleteDeskView({ actorId: ctx.principal!.userId, ...input });
        } catch (err) {
          mapError(err);
        }
      }),

    viewsCounts: mountRecord(
      SUPPORT_DESK_VIEWS_COUNTS,
      async ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return { counts: await support.deskViewCounts(ctx.principal.userId) };
      },
      supportRefusal,
    ),

    assign: mountRecord(
      SUPPORT_DESK_ASSIGN,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.assignTo({ operatorId: ctx.principal.userId, ...input });
      },
      supportRefusal,
    ),
  });
}

export type SupportRouter = ReturnType<typeof createSupportRouter>;
