import { z } from 'zod';
import { scopedProcedure } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { SUPPORT_MY_LINKED_RECORDS } from '@intafaced/contracts/support-customer-procedures';
import {
  SUPPORT_DESK_TICKET_LINKS,
  SUPPORT_TICKET_LINK_KINDS,
  supportTicketLinkSchema,
} from '@intafaced/contracts/support-desk-procedures';
import type { TicketLinks } from './ticket-links.js';
import { requireSupportOps } from './support-service.js';
import { supportRefusal } from './record-refusal.js';

const inlineSchema1 = z
  .object({ ticketId: z.string().guid(), kind: z.enum(SUPPORT_TICKET_LINK_KINDS), recordId: z.string().min(1).max(200) })
  .strict();

export function ticketLinkProcedures(links: TicketLinks, mapError: (err: unknown) => never) {
  return {
    linkRecord: scopedProcedure('support:ops')
      .input(inlineSchema1)
      .output(supportTicketLinkSchema)
      .mutation(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await links.link(ctx.principal!.userId, input);
        } catch (err) {
          mapError(err);
        }
      }),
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
