import 'server-only';
import { createHash } from 'node:crypto';
import { SUPPORT_DESK_SET_STATUS } from '@intafaced/contracts/support-desk-procedures';
import { SUPPORT_COMMENT, SUPPORT_GET, SUPPORT_LIST_COMMENTS } from '@intafaced/contracts/support-customer-procedures';
import { SUPPORT_LIST_QUEUE } from '@intafaced/contracts/support-list-queue-procedures';
import {
  founderRecordCall,
  founderRecordRead,
  partFrom,
  type FounderCallContext,
  type FounderCallResult,
  type PartLabels,
} from '@/lib/desk';
import { DESK_COMMENTS_READ, QUEUE_PAGE, readQueueResult, type SupportActionRequest } from './model';
import { SUPPORT_OPS_FORBIDDEN, SUPPORT_OPS_FORBIDDEN_BODY } from './refusal';
import type { SupportQueueView, SupportTicketView } from './types';

const LABELS: PartLabels = {
  service: 'svc-support',
  forbiddenMessage: `${SUPPORT_OPS_FORBIDDEN}. ${SUPPORT_OPS_FORBIDDEN_BODY}`,
};

const readQueuePage = (raw: unknown) => readQueueResult(raw, QUEUE_PAGE);

export async function loadQueue(ctx: FounderCallContext, now: Date = new Date()): Promise<SupportQueueView> {
  const result = await founderRecordRead(ctx, SUPPORT_LIST_QUEUE, { limit: QUEUE_PAGE }, readQueuePage);
  return { asOf: now.toISOString(), queue: partFrom(result, (d) => d, LABELS) };
}

export async function loadTicket(ctx: FounderCallContext, ticketId: string, now: Date = new Date()): Promise<SupportTicketView> {
  const [ticket, comments] = await Promise.all([
    founderRecordCall(ctx, SUPPORT_GET, { ticketId }),
    founderRecordCall(ctx, SUPPORT_LIST_COMMENTS, { ticketId, limit: DESK_COMMENTS_READ }),
  ]);
  const detail = partFrom(ticket, (t) => ({ ticket: t, comments: partFrom(comments, (c) => c, LABELS) }), LABELS);
  return { asOf: now.toISOString(), detail };
}

function replyKey(ticketId: string, agentId: string, commentCount: number, body: string): string {
  const text = createHash('sha256').update(body).digest('hex').slice(0, 32);
  return `admin-reply:${ticketId}:${agentId}:${commentCount}:${text}`;
}

export async function runSupportAction(ctx: FounderCallContext, request: SupportActionRequest): Promise<FounderCallResult<unknown>> {
  if (request.action === 'reply') {
    return founderRecordCall(ctx, SUPPORT_COMMENT, {
      ticketId: request.ticketId,
      body: request.body,
      clientRequestId: replyKey(request.ticketId, ctx.session.userId, request.commentCount ?? 0, request.body),
    });
  }
  return founderRecordCall(ctx, SUPPORT_DESK_SET_STATUS, {
    ticketId: request.ticketId,
    status: request.status,
    ...(request.note ? { note: request.note } : {}),
  });
}
