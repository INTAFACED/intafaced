import { SUPPORT_ATTACHMENT_LIMITS } from '@intafaced/contracts/support-customer-procedures';
import { TRPCError } from '@trpc/server';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { supportAttachmentSetKey } from '@intafaced/contracts/support-attachments';
import {
  SUPPORT_DESK_ATTACHMENT_STATUS,
  SUPPORT_DESK_SET_ATTACHMENT_SETTINGS,
} from '@intafaced/contracts/support-desk-settings-procedures';
import {
  SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION,
  supportAttachmentSettingsSetPayloadHash,
} from '@intafaced/contracts/support-settings-approval';
import { consumeSupportApproval, unwiredApprovalConsumer, type ActionApprovalConsumer } from './action-approval-consume.js';
import { AttachmentSettingsStaleError, attachmentChangesOf, type AttachmentSettingsBook } from './attachment-settings.js';
import { supportRefusal } from './record-refusal.js';
import { requireSupportOps, type SupportService } from './support-service.js';
import { userCopy } from './user-copy.js';

/**
 * `attachmentLimits` is the read a signed-in customer or an operator makes: a blank limit is `null` and `missing` names
 * the first piece an attach lacks, so a screen can say what is not set rather than guess. `attachmentStatus` is the
 * operator's view of all five pieces. `setAttachmentSettings` is the operator write: a staff lead on a `support:ops`
 * session plus a second-person identity action approval (until `support:admin` exists), with a reason, from the revision
 * they read.
 */
export function attachmentProcedures(
  book: AttachmentSettingsBook,
  support: Pick<SupportService, 'listStaff' | 'attachmentLimits' | 'attachmentStatus'>,
  approvals: ActionApprovalConsumer = unwiredApprovalConsumer(),
) {
  return {
    attachmentLimits: mountRecord(SUPPORT_ATTACHMENT_LIMITS, () => support.attachmentLimits(), supportRefusal),

    attachmentStatus: mountRecord(
      SUPPORT_DESK_ATTACHMENT_STATUS,
      ({ ctx }) => {
        requireSupportOps(ctx.principal);
        return support.attachmentStatus();
      },
      supportRefusal,
    ),

    setAttachmentSettings: mountRecord(
      SUPPORT_DESK_SET_ATTACHMENT_SETTINGS,
      async ({ ctx, input }) => {
        requireSupportOps(ctx.principal);
        const actorId = ctx.principal.userId;
        const actor = (await support.listStaff()).find((member) => member.userId === actorId);
        if (actor?.role !== 'lead') {
          throw new TRPCError({ code: 'FORBIDDEN', message: userCopy('support.not_lead') });
        }
        const approval = await consumeSupportApproval(approvals, {
          input,
          actionType: SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION,
          payloadHash: supportAttachmentSettingsSetPayloadHash(input),
          requestId: supportAttachmentSetKey(input.expectedRevision),
          actorId,
        });
        try {
          await book.set({
            changes: attachmentChangesOf(input),
            expectedRevision: input.expectedRevision,
            by: actorId,
            reason: input.reason,
            at: new Date().toISOString(),
            approval,
          });
        } catch (err) {
          if (err instanceof AttachmentSettingsStaleError) {
            throw new TRPCError({ code: 'CONFLICT', message: 'support.attachment_revision_stale', cause: err });
          }
          throw err;
        }
        return support.attachmentLimits();
      },
      supportRefusal,
    ),
  };
}
