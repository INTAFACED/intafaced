import {
  SUPPORT_ATTACH,
  SUPPORT_ATTACHMENT_DOWNLOAD,
  SUPPORT_ATTACHMENT_LIMITS,
  SUPPORT_CLOSE,
  SUPPORT_KB_FEEDBACK,
  SUPPORT_KB_RELATED,
  SUPPORT_RATE,
  SUPPORT_RATED_MINE,
  SUPPORT_RATING,
  SUPPORT_TICKET_ATTACHMENTS,
} from '@intafaced/contracts/support-customer-procedures';
import type { ApiClient } from '../../shared/api';
import { plainSupportResult } from './support-refusal';

export function readRating(api: ApiClient, ticketId: string, userId: string | null, signal?: AbortSignal) {
  return api.call(
    SUPPORT_RATING,
    { ticketId },
    { signal, accept: (row) => row === null || (row.ticketId === ticketId && row.userId === userId) },
  );
}

export function readRatedTicketIds(api: ApiClient, signal?: AbortSignal) {
  return api.call(SUPPORT_RATED_MINE, undefined, { signal });
}

export async function closeRequest(api: ApiClient, input: { ticketId: string; userId: string | null; clientRequestId: string }) {
  return plainSupportResult(
    await api.call(
      SUPPORT_CLOSE,
      { ticketId: input.ticketId, clientRequestId: input.clientRequestId },
      { accept: (row) => row.id === input.ticketId && row.userId === input.userId && row.status === 'closed' },
    ),
  );
}

export async function rateRequest(
  api: ApiClient,
  input: { ticketId: string; userId: string | null; score: number; note: string; clientRequestId: string },
) {
  const note = input.note.trim();
  return plainSupportResult(
    await api.call(
      SUPPORT_RATE,
      { ticketId: input.ticketId, score: input.score, ...(note ? { note } : {}), clientRequestId: input.clientRequestId },
      { accept: (row) => row.ticketId === input.ticketId && row.userId === input.userId && row.score === input.score },
    ),
  );
}

export async function attachFile(
  api: ApiClient,
  input: {
    ticketId: string;
    userId: string | null;
    name: string;
    contentType: string;
    bodyBase64: string;
    byteLength: number;
    clientRequestId: string;
  },
) {
  return plainSupportResult(
    await api.call(
      SUPPORT_ATTACH,
      {
        ticketId: input.ticketId,
        clientRequestId: input.clientRequestId,
        contentType: input.contentType,
        bodyBase64: input.bodyBase64,
        ...(input.name ? { name: input.name } : {}),
      },
      { accept: (row) => row.ticketId === input.ticketId && row.ownerId === input.userId && row.byteLength === input.byteLength },
    ),
  );
}

export async function sendArticleFeedback(
  api: ApiClient,
  input: { articleId: string; userId: string | null; helpful: boolean; clientRequestId: string; comment?: string; openRequest?: boolean },
) {
  return plainSupportResult(
    await api.call(
      SUPPORT_KB_FEEDBACK,
      {
        id: input.articleId,
        helpful: input.helpful,
        clientRequestId: input.clientRequestId,
        ...(input.comment ? { comment: input.comment } : {}),
        ...(input.openRequest ? { openRequest: true } : {}),
      },
      { accept: (row) => row.articleId === input.articleId && row.userId === input.userId },
    ),
  );
}

export function readRelated(api: ApiClient, articleId: string, signal?: AbortSignal) {
  return api.call(SUPPORT_KB_RELATED, { id: articleId }, { signal });
}

export function readAttachLimits(api: ApiClient, signal?: AbortSignal) {
  return api.call(SUPPORT_ATTACHMENT_LIMITS, undefined, { signal });
}

export function readTicketFiles(api: ApiClient, ticketId: string, userId: string | null, limit: number, signal?: AbortSignal) {
  return api.call(
    SUPPORT_TICKET_ATTACHMENTS,
    { ticketId, limit },
    { signal, accept: (rows) => rows.every((row) => row.ticketId === ticketId && row.ownerId === userId) },
  );
}

export async function downloadFile(api: ApiClient, attachmentId: string) {
  return plainSupportResult(await api.call(SUPPORT_ATTACHMENT_DOWNLOAD, { attachmentId }));
}
