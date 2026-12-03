import 'server-only';
import { IDENTITY_ACTION_APPROVAL_APPROVE, IDENTITY_ACTION_APPROVAL_PROPOSE } from '@intafaced/contracts/identity-action-approval-records';
import {
  SUPPORT_DESK_ATTACHMENT_STATUS,
  SUPPORT_DESK_SET_ATTACHMENT_SETTINGS,
} from '@intafaced/contracts/support-desk-settings-procedures';
import {
  SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION,
  supportAttachmentSettingsSetPayloadHash,
} from '@intafaced/contracts/support-settings-approval';
import { founderRecordCall, type FounderCallContext, type FounderCallResult, partFrom, type Part, type PartLabels } from '@/lib/desk';
import { SUPPORT_OPS_FORBIDDEN, SUPPORT_OPS_FORBIDDEN_BODY } from './refusal';
import { heldTo } from './reply-check';
import { piecesInOrder, type AttachmentLimits, type AttachmentSetRequest, type AttachmentStatus } from './attachments';

export interface SupportAttachmentsView {
  readonly asOf: string;
  readonly status: Part<AttachmentStatus>;
}

const LABELS: PartLabels = {
  service: 'svc-support',
  forbiddenMessage: `${SUPPORT_OPS_FORBIDDEN}. ${SUPPORT_OPS_FORBIDDEN_BODY}`,
};

export async function loadAttachments(ctx: FounderCallContext, now: Date = new Date()): Promise<SupportAttachmentsView> {
  const result = heldTo(await founderRecordCall(ctx, SUPPORT_DESK_ATTACHMENT_STATUS, undefined), piecesInOrder);
  return { asOf: now.toISOString(), status: partFrom(result, (s) => s, LABELS) };
}

const payloadHashOf = (request: AttachmentSetRequest) =>
  supportAttachmentSettingsSetPayloadHash({
    ...request.changes,
    expectedRevision: request.expectedRevision,
    reason: request.reason,
  });

/** Step 1 of dual control: ask svc-identity for a second founder's approval bound to this exact attachment limit change. */
export function proposeAttachmentApproval(ctx: FounderCallContext, request: AttachmentSetRequest) {
  return founderRecordCall(ctx, IDENTITY_ACTION_APPROVAL_PROPOSE, {
    actionType: SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION,
    targetService: 'svc-support',
    targetId: SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION,
    expectedVersion: '1',
    payloadHash: payloadHashOf(request),
    policyVersion: 'v1',
  });
}

/** Step 2 of dual control: a second founder approves this exact attachment limit change by its payload hash. */
export function approveAttachmentApproval(ctx: FounderCallContext, request: AttachmentSetRequest, approvalId: string) {
  return founderRecordCall(ctx, IDENTITY_ACTION_APPROVAL_APPROVE, {
    approvalId,
    expectedPayloadHash: payloadHashOf(request),
  });
}

/** Set as the signed-in founder: svc-support takes the actor from the verified session and requires a lead plus second-person approval. */
export function setAttachments(ctx: FounderCallContext, request: AttachmentSetRequest): Promise<FounderCallResult<AttachmentLimits>> {
  return founderRecordCall(ctx, SUPPORT_DESK_SET_ATTACHMENT_SETTINGS, {
    ...request.changes,
    expectedRevision: request.expectedRevision,
    reason: request.reason,
    ...(request.approvalId !== undefined ? { approvalId: request.approvalId } : {}),
    ...(request.operationId !== undefined ? { operationId: request.operationId } : {}),
  });
}
