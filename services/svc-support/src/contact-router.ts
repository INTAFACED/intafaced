import { TRPCError } from '@trpc/server';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { supportContactSetKey } from '@intafaced/contracts/support-contact';
import { SUPPORT_CONTACT_CHANNELS, SUPPORT_DESK_SET_CONTACT_CHANNELS } from '@intafaced/contracts/support-desk-settings-procedures';
import { SUPPORT_CONTACT_SET_ACTION, supportContactSetPayloadHash } from '@intafaced/contracts/support-settings-approval';
import { consumeSupportApproval, unwiredApprovalConsumer, type ActionApprovalConsumer } from './action-approval-consume.js';
import { ContactStaleError, contactChangesOf, type ContactBook } from './contact-channels.js';
import { supportRefusal } from './record-refusal.js';
import { requireSupportOps, type SupportService } from './support-service.js';
import { userCopy } from './user-copy.js';

/**
 * `contactChannels` is the public read: the help centre shows it to a signed-out visitor, and a blank channel is `null`, not
 * an error. `setContactChannels` is the operator write: a staff lead on a `support:ops` session plus a second-person
 * identity action approval (until `support:admin` exists), with a reason, from the revision the operator read.
 */
export function contactProcedures(
  book: ContactBook,
  support: Pick<SupportService, 'listStaff'>,
  approvals: ActionApprovalConsumer = unwiredApprovalConsumer(),
) {
  return {
    contactChannels: mountRecord(SUPPORT_CONTACT_CHANNELS, () => book.get(), supportRefusal),

    setContactChannels: mountRecord(
      SUPPORT_DESK_SET_CONTACT_CHANNELS,
      async ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        const actorId = ctx.principal.userId;
        const actor = (await support.listStaff()).find((member) => member.userId === actorId);
        if (actor?.role !== 'lead') {
          throw new TRPCError({ code: 'FORBIDDEN', message: userCopy('support.not_lead') });
        }
        const approval = await consumeSupportApproval(approvals, {
          input,
          actionType: SUPPORT_CONTACT_SET_ACTION,
          payloadHash: supportContactSetPayloadHash(input),
          requestId: supportContactSetKey(input.expectedRevision),
          actorId,
        });
        try {
          return await book.set({
            changes: contactChangesOf(input),
            expectedRevision: input.expectedRevision,
            by: actorId,
            reason: input.reason,
            at: new Date().toISOString(),
            approval,
          });
        } catch (err) {
          if (err instanceof ContactStaleError) {
            throw new TRPCError({ code: 'CONFLICT', message: 'support.contact_revision_stale', cause: err });
          }
          throw err;
        }
      },
      supportRefusal,
    ),
  };
}
