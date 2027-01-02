import { ticketLinkProcedures } from './ticket-links-router.js';
import { TRPCError } from '@trpc/server';
import { AuthError } from '@intafaced/auth';
import { WithdrawalFreezes } from './withdrawal-freeze.js';
import { withdrawalFreezeProcedures } from './withdrawal-freeze-router.js';
import { AccountFreezes } from './account-freeze.js';
import { accountFreezeProcedures } from './account-freeze-router.js';
import { MemoryLinkBook, TicketLinks } from './ticket-links.js';
import { guestProcedures } from './guest-router.js';
import { officialChannelProcedures } from './official-channels.js';
import type { OfficialChannelList } from '@intafaced/contracts';
import type { GuestRequests } from './guest-requests.js';
import { z } from 'zod';
import {
  SUPPORT_CATEGORY_UNKNOWN,
  SUPPORT_CATEGORY_GUIDED,
  SUPPORT_GUIDED_CATEGORIES,
  supportTicketCategorySchema,
} from '@intafaced/contracts/support';
import { router, scopedProcedure } from '@intafaced/contracts/trpc';
import { MemoryCheckBook, VerificationChecks } from './verification-checks.js';
import { verificationCheckProcedures } from './verification-checks-router.js';
import { MemoryReadGrantBook, ReadGrants } from './read-grants.js';
import { SupportError, SupportService, requireSupportOps } from './support-service.js';
import type { TicketKbLoopObserver } from './ticket-kb-loop-observation.js';
import { userCopy } from './user-copy.js';
import { supportRefusal, supportTrpcError } from './record-refusal.js';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  SUPPORT_DESK_GROUPS_ADD_MEMBER,
  SUPPORT_DESK_GROUPS_LIST,
  SUPPORT_DESK_GROUPS_LOG,
  SUPPORT_DESK_GROUPS_REMOVE_MEMBER,
  SUPPORT_DESK_GROUPS_SAVE,
  SUPPORT_DESK_SCOPE,
  SUPPORT_DESK_SET_STATUS,
} from '@intafaced/contracts/support-desk-procedures';
import {
  SUPPORT_CLOSE,
  SUPPORT_COMMENT,
  SUPPORT_CREATE,
  SUPPORT_GET,
  SUPPORT_LIST_COMMENTS,
  SUPPORT_LIST_MINE,
  SUPPORT_RATE,
  SUPPORT_RATING,
} from '@intafaced/contracts/support-customer-procedures';
import { SUPPORT_LIST_ALL, SUPPORT_LIST_QUEUE } from '@intafaced/contracts/support-list-queue-procedures';

export function mapError(err: unknown): never {
  if (err instanceof SupportError) throw supportTrpcError(err);
  if (err instanceof AuthError) throw new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
  throw err;
}

export type DeskScopeReader = Pick<SupportService, 'deskIsRestricted' | 'listAllTicketsInScope'>;

const inlineSchema1 = z
  .object({
    limit: z.number().int().positive().max(500).optional(),
    filter: z.unknown().optional(),
    sort: z.unknown().nullable().optional(),
    q: z.string().max(200).optional(),
  })
  .optional();
const inlineSchema5 = z.object({
  act: z.enum(['complete_withdrawal', 'unfreeze_account', 'move_money']),
  ticketId: z.string().guid().optional(),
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
  scope?: DeskScopeReader,
  guests?: GuestRequests,
  checks: VerificationChecks = new VerificationChecks(new MemoryCheckBook(), support, null),
  officialChannels: OfficialChannelList | null = null,
  freezes: WithdrawalFreezes = new WithdrawalFreezes(support, null),
  links: TicketLinks = new TicketLinks(new MemoryLinkBook(), support),
  reads: ReadGrants = new ReadGrants({ book: new MemoryReadGrantBook(), support, linkedWithdrawals: async () => [] }),
  accountFreezes: AccountFreezes = new AccountFreezes(support, null),
) {
  return router({
    ...withdrawalFreezeProcedures(freezes, mapError),
    ...accountFreezeProcedures(accountFreezes),
    ...ticketLinkProcedures(links),
    ...guestProcedures(guests, mapError),
    ...verificationCheckProcedures(checks, reads),
    ...officialChannelProcedures(officialChannels),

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
        const ticket = await support.createTicket({ userId, ...input });
        loop?.markTicketCreateSuccess();
        return ticket;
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

    listAll: scopedProcedure('support:ops')
      .input(inlineSchema1)
      .output(SUPPORT_LIST_ALL.output)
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

    staffAppoint: scopedProcedure('support:ops')
      .input(inlineSchema7)
      .mutation(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          const { userId: actorId, scopes } = ctx.principal!;
          return await support.appointStaff({ actorId, runsTheHouse: scopes.includes('admin:write'), ...input });
        } catch (err) {
          mapError(err);
        }
      }),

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

    groupsLog: mountRecord(
      SUPPORT_DESK_GROUPS_LOG,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.groupHistory({ actorId: ctx.principal.userId, groupId: input.groupId });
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
          return await support.setTicketGroup({ actorId: ctx.principal!.userId, ...input });
        } catch (err) {
          mapError(err);
        }
      }),
  });
}

export type SupportRouter = ReturnType<typeof createSupportRouter>;
