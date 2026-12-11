import type { SupportTicket, SupportTicketStatus } from '@intafaced/contracts';
import { queueTimingHonesty, type QueueTimingHonesty } from './sla-honesty.js';
import type { ResponseDue } from './response-targets.js';

export const CATEGORY_WEIGHT: Readonly<Record<string, number>> = {
  account: 40,
  trading: 30,
  deposit_withdraw: 70,
  phishing: 60,
  fraud_report: 60,
  complaint: 50,
  bereavement: 50,
  scam: 70,
  other: 10,
};

export type QueueEntry = {
  readonly ticketId: string;
  readonly userId: string;
  readonly category: string;
  readonly status: SupportTicketStatus;
  readonly subject: string;
  readonly score: number;
  readonly ageMs: number;
  readonly createdAt: string;
  readonly timingKind: QueueTimingHonesty['timingKind'];
  readonly sla: false;
  readonly responseDue: ResponseDue | null;
};

export type QueueResult = { readonly status: 'ok'; readonly entries: readonly QueueEntry[] } | { readonly status: 'empty' };

export const QUEUE_LIST_LIMIT_UNSET = 'support.queue_list_limit_unset' as const;

const QUEUE_LIST_LIMIT_MAX = 500;

export class OperatorQueueLimitUnsetError extends Error {
  readonly code = QUEUE_LIST_LIMIT_UNSET;
  constructor() {
    super(QUEUE_LIST_LIMIT_UNSET);
    this.name = 'OperatorQueueLimitUnsetError';
  }
}

export function assertOperatorQueueLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new OperatorQueueLimitUnsetError();
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new OperatorQueueLimitUnsetError();
  }
  return Math.min(QUEUE_LIST_LIMIT_MAX, n);
}

export const RECOVERY_LINK_WEIGHT = 80;

export function ticketQueueScore(ticket: SupportTicket, now: Date, recovery: ReadonlySet<string>): number {
  const createdMs = Date.parse(ticket.createdAt);
  const ageMs = Number.isFinite(createdMs) ? Math.max(0, now.getTime() - createdMs) : 0;
  const ageHours = Math.floor(ageMs / 3_600_000);
  const category = CATEGORY_WEIGHT[ticket.category] ?? CATEGORY_WEIGHT.other ?? 10;
  const cat = recovery.has(ticket.id) ? Math.max(category, RECOVERY_LINK_WEIGHT) : category;
  return cat + Math.min(ageHours, 72);
}
const NO_RECOVERY: ReadonlySet<string> = new Set();

export function rankOperatorQueue(tickets: readonly SupportTicket[], now: Date, recovery: ReadonlySet<string> = NO_RECOVERY): QueueEntry[] {
  const nowMs = now.getTime();
  const entries: QueueEntry[] = [];

  for (const t of tickets) {
    if (t.status !== 'open' && t.status !== 'pending') continue;
    if (t.assigneeId) continue;
    const createdMs = Date.parse(t.createdAt);
    const ageMs = Number.isFinite(createdMs) ? Math.max(0, nowMs - createdMs) : 0;
    const score = ticketQueueScore(t, now, recovery);
    entries.push({
      ticketId: t.id,
      userId: t.userId,
      category: t.category,
      status: t.status,
      subject: t.subject,
      score,
      ageMs,
      createdAt: t.createdAt,
      ...queueTimingHonesty(),
      responseDue: null,
    });
  }

  entries.sort((a, b) => b.score - a.score || a.createdAt.localeCompare(b.createdAt));
  return entries;
}

export function buildOperatorQueue(
  tickets: readonly SupportTicket[],
  options: { now?: Date; limit?: number; recovery?: ReadonlySet<string> } = {},
): QueueResult {
  const limit = assertOperatorQueueLimit(options.limit);
  const entries = rankOperatorQueue(tickets, options.now ?? new Date(), options.recovery);
  if (entries.length === 0) return { status: 'empty' };
  return { status: 'ok', entries: entries.slice(0, limit) };
}

export function assignNext(
  tickets: readonly SupportTicket[],
  options: { now?: Date; excludeTicketIds?: ReadonlySet<string>; recovery?: ReadonlySet<string> } = {},
): QueueEntry | null {
  const entries = rankOperatorQueue(tickets, options.now ?? new Date(), options.recovery);
  const exclude = options.excludeTicketIds;
  for (const e of entries) {
    if (exclude && exclude.has(e.ticketId)) continue;
    return e;
  }
  return null;
}

export type ClaimOk = {
  readonly status: 'ok';
  readonly ticket: SupportTicket;
};

export type ClaimRefuse = {
  readonly status: 'refuse';
  readonly reason: 'not_found' | 'not_queueable' | 'already_claimed' | 'invalid_operator' | 'not_assignee';
};

export type ClaimResult = ClaimOk | ClaimRefuse;

export function claimTicket(input: { tickets: readonly SupportTicket[]; ticketId: string; operatorId: string; now?: Date }): ClaimResult {
  const operatorId = input.operatorId?.trim() ?? '';
  if (!operatorId) return { status: 'refuse', reason: 'invalid_operator' };
  const ticket = input.tickets.find((t) => t.id === input.ticketId);
  if (!ticket) return { status: 'refuse', reason: 'not_found' };
  if (ticket.status !== 'open' && ticket.status !== 'pending') {
    return { status: 'refuse', reason: 'not_queueable' };
  }
  if (ticket.assigneeId && ticket.assigneeId !== operatorId) {
    return { status: 'refuse', reason: 'already_claimed' };
  }
  const now = (input.now ?? new Date()).toISOString();
  return {
    status: 'ok',
    ticket: {
      ...ticket,
      assigneeId: operatorId,
      status: ticket.status === 'open' ? 'pending' : ticket.status,
      updatedAt: now,
    },
  };
}
