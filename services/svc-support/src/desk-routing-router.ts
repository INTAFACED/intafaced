import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  SUPPORT_DESK_AVAILABILITY_LOG,
  SUPPORT_DESK_GROUPS_LOG,
  SUPPORT_DESK_ROUTING_OVERVIEW,
  SUPPORT_DESK_ROUTING_SET_MODE,
  SUPPORT_DESK_ROUTING_WAITING,
  SUPPORT_DESK_STAFF_SET_ROUTING,
  SUPPORT_DESK_TICKET_ROUTING,
  SUPPORT_DESK_TICKET_SET_SKILL,
} from '@intafaced/contracts/support-desk-procedures';
import type { DeskRouting } from './desk-routing.js';
import { requireSupportOps, type SupportService } from './support-service.js';
import { supportRefusal } from './record-refusal.js';

export function routingProcedures(routing: DeskRouting, support: SupportService) {
  return {
    routingOverview: mountRecord(
      SUPPORT_DESK_ROUTING_OVERVIEW,
      ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return routing.overview(ctx.principal.userId);
      },
      supportRefusal,
    ),

    routingSetMode: mountRecord(
      SUPPORT_DESK_ROUTING_SET_MODE,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return routing.setMode(ctx.principal.userId, input);
      },
      supportRefusal,
    ),

    staffSetRouting: mountRecord(
      SUPPORT_DESK_STAFF_SET_ROUTING,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return routing.setStaffRouting(ctx.principal.userId, input);
      },
      supportRefusal,
    ),

    ticketSetRequiredSkill: mountRecord(
      SUPPORT_DESK_TICKET_SET_SKILL,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return routing.setRequiredSkill(ctx.principal.userId, input);
      },
      supportRefusal,
    ),

    ticketRouting: mountRecord(
      SUPPORT_DESK_TICKET_ROUTING,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return routing.ticketState(ctx.principal.userId, input.ticketId);
      },
      supportRefusal,
    ),

    routingWaiting: mountRecord(
      SUPPORT_DESK_ROUTING_WAITING,
      ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return routing.waiting(ctx.principal.userId);
      },
      supportRefusal,
    ),

    staffAvailabilityLog: mountRecord(
      SUPPORT_DESK_AVAILABILITY_LOG,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return support.staffAvailabilityHistory({ actorId: ctx.principal.userId, userId: input?.userId });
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
  };
}
