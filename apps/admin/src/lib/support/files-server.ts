import 'server-only';
import { SUPPORT_DESK_ATTACH_OPS, SUPPORT_DESK_ATTACHMENT_DOWNLOAD_OPS } from '@intafaced/contracts/support-desk-settings-procedures';
import {
  founderRecordCall,
  type FounderCallContext,
  type FounderCallResult,
  partFrom,
  type Part,
  type PartLabels,
  founderRecordRead,
} from '@/lib/desk';
import { SUPPORT_OPS_FORBIDDEN, SUPPORT_OPS_FORBIDDEN_BODY } from './refusal';
import { heldTo } from './reply-check';
import {
  addedByOperatorOn,
  downloadServes,
  FILES_PAGE,
  readTicketFiles,
  type FileDownload,
  type TicketFile,
  type UploadParams,
} from './files';
import { SUPPORT_TICKET_ATTACHMENTS } from '@intafaced/contracts/support-customer-procedures';

export interface TicketFilesView {
  readonly asOf: string;
  readonly files: Part<TicketFile[]>;
}

const LABELS: PartLabels = {
  service: 'svc-support',
  forbiddenMessage: `${SUPPORT_OPS_FORBIDDEN}. ${SUPPORT_OPS_FORBIDDEN_BODY}`,
};

export async function loadTicketFiles(ctx: FounderCallContext, ticketId: string, now: Date = new Date()): Promise<TicketFilesView> {
  const result = await founderRecordRead(ctx, SUPPORT_TICKET_ATTACHMENTS, { ticketId, limit: FILES_PAGE }, (raw) => {
    const rows = readTicketFiles(raw);
    return rows && rows.every((row) => row.ticketId === ticketId) ? rows : null;
  });
  return { asOf: now.toISOString(), files: partFrom(result, (rows) => rows, LABELS) };
}

export async function downloadTicketFile(ctx: FounderCallContext, attachmentId: string): Promise<FounderCallResult<FileDownload>> {
  return heldTo(await founderRecordCall(ctx, SUPPORT_DESK_ATTACHMENT_DOWNLOAD_OPS, { attachmentId }), (got) =>
    downloadServes(got, attachmentId),
  );
}

export async function uploadTicketFile(
  ctx: FounderCallContext,
  params: UploadParams,
  bytes: Uint8Array,
): Promise<FounderCallResult<TicketFile>> {
  const input = {
    ticketId: params.ticketId,
    clientRequestId: params.clientRequestId,
    contentType: params.contentType,
    bodyBase64: Buffer.from(bytes).toString('base64'),
  };
  return heldTo(await founderRecordCall(ctx, SUPPORT_DESK_ATTACH_OPS, input), (file) => addedByOperatorOn(file, params.ticketId));
}
