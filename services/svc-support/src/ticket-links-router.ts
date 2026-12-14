import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { SUPPORT_MY_LINKED_RECORDS } from '@intafaced/contracts/support-customer-procedures';
import { SUPPORT_DESK_LINK_RECORD, SUPPORT_DESK_TICKET_LINKS } from '@intafaced/contracts/support-desk-procedures';
import type { TicketLinks } from './ticket-links.js';
import { requireSupportOps } from './support-service.js';
import { supportRefusal } from './record-refusal.js';

export function ticketLinkProcedures(links: TicketLinks) {
  return {
    linkRecord: mountRecord(
      SUPPORT_DESK_LINK_RECORD,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return links.link(ctx.principal.userId, input);
      },
      supportRefusal,
    ),
    myLinkedRecords: mountRecord(
      SUPPORT_MY_LINKED_RECORDS,
      ({ ctx, input }) => links.mine(ctx.principal.userId, input.ticketId),
      supportRefusal,
    ),
    ticketLinks: mountRecord(
      SUPPORT_DESK_TICKET_LINKS,
      ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        return links.list(ctx.principal.userId, input.ticketId);
      },
      supportRefusal,
    ),
  };
}
