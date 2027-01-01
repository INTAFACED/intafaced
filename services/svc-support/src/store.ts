import { createHash, randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import type {
  SupportCaseFile,
  SupportComment,
  SupportKbArticle,
  SupportTicket,
  SupportTicketEvent,
  SupportTicketEventKind,
  SupportTicketStatus,
} from '@intafaced/contracts';
import {
  supportEscalationReasonSchema,
  supportTicketCategorySchema,
  supportTicketEventKindSchema,
  supportTicketStatusSchema,
} from '@intafaced/contracts/support';
import { checkTransition } from './lifecycle.js';
import { checkSupportSettlement } from './settlement-refuse.js';

export type CreateTicketRow = {
  userId: string;
  category: SupportTicket['category'];
  subject: string;
  body: string;
  messageHeaders?: string;
};

export type CreateTicketOnceRow = CreateTicketRow & { clientRequestId: string };

export type AddCommentInput = {
  ticketId: string;
  authorId: string;
  authorRole: 'user' | 'operator';
  visibility?: 'public' | 'internal';
  body: string;
  clientRequestId?: string;
  userCap?: number | null;
  expectedSequence?: number;
};

export type AddCommentResult =
  | {
      readonly status: 'ok';
      readonly comment: SupportComment;
      readonly ticket: SupportTicket;
      readonly reopened: boolean;
      readonly replay?: boolean;
    }
  | { readonly status: 'refuse'; readonly reason: 'not_found' | 'terminal' | 'cap_unset' | 'cap_reached' | 'idempotency_conflict' }
  | { readonly status: 'refuse'; readonly reason: 'stale'; readonly newer: readonly SupportTicketEvent[] };

type CommentReceipt = { fingerprint: string; comment: SupportComment };

function commentFingerprint(input: AddCommentInput): string {
  const said =
    input.visibility === 'internal'
      ? [input.ticketId, input.authorRole, 'internal', input.body]
      : [input.ticketId, input.authorRole, input.body];
  return createHash('sha256').update(JSON.stringify(said)).digest('hex');
}

const commentProcedure = (input: AddCommentInput) => (input.visibility === 'internal' ? 'support.note' : 'support.comment');

const receiptComment = (comment: SupportComment): SupportComment => ({ ...comment, visibility: comment.visibility ?? 'public' });

function assertNoteAuthor(input: AddCommentInput): void {
  if (input.visibility === 'internal' && input.authorRole !== 'operator') throw new Error('only an operator writes an internal note');
}

export type SetStatusResult =
  | { readonly status: 'ok'; readonly ticket: SupportTicket }
  | { readonly status: 'refuse'; readonly reason: 'not_found' | 'illegal_transition' | 'same_status' | 'settle' }
  | { readonly status: 'refuse'; readonly reason: 'stale'; readonly newer: readonly SupportTicketEvent[] };

const PURE_READS: ReadonlySet<SupportTicketEventKind> = new Set(['grounding_read', 'charts_lookup']);

export function newerByOthers(events: readonly SupportTicketEvent[], expectedSequence: number, actorId: string): SupportTicketEvent[] {
  return events
    .filter((row) => row.sequence > expectedSequence && row.actorId !== actorId && !PURE_READS.has(row.kind))
    .sort((a, b) => a.sequence - b.sequence);
}

export type SetStatusInput = {
  ticketId: string;
  status: SupportTicketStatus;
  operatorId: string;
  note?: string | null;
  expectedSequence?: number;
};

export type TicketMergeRecord = {
  sourceId: string;
  survivorId: string;
  actorId: string;
  reason: string;
  commentsMoved: number;
  attachmentsMoved: number;
  mergedAt: string;
};

export interface SupportStore {
  createTicket(input: CreateTicketRow): Promise<SupportTicket>;
  createTicketOnce(input: CreateTicketOnceRow): Promise<SupportTicket>;
  listByUser(userId: string, options?: { limit?: number }): Promise<SupportTicket[]>;
  listAll(options?: { limit?: number }): Promise<SupportTicket[]>;
  findById(ticketId: string): Promise<SupportTicket | null>;
  addComment(input: AddCommentInput): Promise<AddCommentResult>;
  listComments(ticketId: string, options?: { limit?: number; withInternal?: boolean }): Promise<SupportComment[]>;
  setStatus(input: SetStatusInput): Promise<SetStatusResult>;
  findMergeBySource(sourceId: string): Promise<TicketMergeRecord | null>;
  closeByOwner(input: { userId: string; ticketId: string; clientRequestId: string }): Promise<CloseByOwnerResult>;
  rateByOwner(input: {
    userId: string;
    ticketId: string;
    score: number;
    note?: string | null;
    clientRequestId: string;
  }): Promise<RateByOwnerResult>;
  readRating(input: { userId: string; ticketId: string; asOperator: boolean }): Promise<ReadRatingResult>;
  readReceipt(procedure: string, actorId: string, clientRequestId: string): Promise<unknown | null>;
}

const RATING_NOTE_MAX = 500;
const RATING_SCORE_MIN = 1;
const RATING_SCORE_MAX = 5;

export type TicketRating = {
  ticketId: string;
  userId: string;
  score: number;
  note: string | null;
  createdAt: string;
};

export type CloseByOwnerResult =
  | { readonly status: 'ok'; readonly ticket: SupportTicket }
  | { readonly status: 'refuse'; readonly reason: 'not_found' | 'illegal_transition' | 'same_status' | 'settle' };

export type RateByOwnerResult =
  | { readonly status: 'ok'; readonly rating: TicketRating }
  | { readonly status: 'refuse'; readonly reason: 'not_found' | 'status' | 'already_rated' | 'score' | 'note' };

export type ReadRatingResult =
  { readonly status: 'ok'; readonly rating: TicketRating | null } | { readonly status: 'refuse'; readonly reason: 'not_found' };

function toIso(d: Date | string): string {
  if (typeof d === 'string') return d;
  return d.toISOString();
}

function settlementRefusal(input: {
  toStatus: SupportTicketStatus;
  category: SupportTicket['category'];
  note?: string | null;
  reasons: readonly SupportCaseFile['reason'][];
}): { readonly status: 'refuse'; readonly reason: 'settle' } | null {
  const settle = checkSupportSettlement({
    toStatus: input.toStatus,
    category: input.category,
    note: input.note ?? null,
    escalationReasons: input.reasons,
  });
  if (settle.status === 'refuse') return { status: 'refuse', reason: 'settle' };
  return null;
}

const PgRole = z.enum(['user', 'operator']);

const PgTicket = z.object({
  id: z.string(),
  user_id: z.string(),
  category: supportTicketCategorySchema,
  subject: z.string(),
  body: z.string(),
  message_headers: z.string().nullable(),
  status: supportTicketStatusSchema,
  assignee_id: z.string().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});
type PgTicket = z.infer<typeof PgTicket>;

const PgComment = z.object({
  id: z.string(),
  ticket_id: z.string(),
  author_id: z.string(),
  author_role: PgRole,
  visibility: z.enum(['public', 'internal']),
  body: z.string(),
  created_at: z.date(),
});
type PgComment = z.infer<typeof PgComment>;

type CreateReceipt = { fingerprint: string; ticket: SupportTicket };

function createFingerprint(input: CreateTicketRow): string {
  return createHash('sha256')
    .update(JSON.stringify([input.category, input.subject, input.body, input.messageHeaders ?? null]))
    .digest('hex');
}

async function insertTicketWithOpened(tx: TransactionSql, input: CreateTicketRow): Promise<SupportTicket> {
  const rows = PgTicket.array().parse(
    await tx`
    INSERT INTO support.tickets (user_id, category, subject, body, message_headers, status)
    VALUES (${input.userId}, ${input.category}, ${input.subject}, ${input.body}, ${input.messageHeaders ?? null}, 'open')
    RETURNING id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
  `,
  );
  const ticket = ticketFromPg(rows[0]!);
  await insertEvent(tx, { ticketId: ticket.id, kind: 'opened', actorId: input.userId, actorRole: 'user' });
  return ticket;
}

function ticketFromPg(row: PgTicket): SupportTicket {
  return {
    id: row.id,
    userId: row.user_id,
    category: row.category,
    subject: row.subject,
    body: row.body,
    ...(row.message_headers != null ? { messageHeaders: row.message_headers } : {}),
    status: row.status,
    assigneeId: row.assignee_id,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function commentFromPg(row: PgComment): SupportComment {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    authorId: row.author_id,
    authorRole: row.author_role,
    visibility: row.visibility,
    body: row.body,
    createdAt: toIso(row.created_at),
  };
}

const PgEvent = z.object({
  id: z.string(),
  ticket_id: z.string(),
  sequence: z.number(),
  kind: supportTicketEventKindSchema,
  actor_id: z.string(),
  actor_role: PgRole,
  from_status: supportTicketStatusSchema.nullable(),
  to_status: supportTicketStatusSchema.nullable(),
  note: z.string().nullable(),
  occurred_at: z.date(),
});
type PgEvent = z.infer<typeof PgEvent>;

function eventFromPg(row: PgEvent): SupportTicketEvent {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    sequence: Number(row.sequence),
    kind: row.kind,
    actorId: row.actor_id,
    actorRole: row.actor_role,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    note: row.note,
    occurredAt: toIso(row.occurred_at),
  };
}

async function pgNewerByOthers(
  tx: TransactionSql,
  ticketId: string,
  expectedSequence: number,
  actorId: string,
): Promise<SupportTicketEvent[]> {
  const rows = PgEvent.array().parse(
    await tx`
    SELECT id, ticket_id, sequence, kind, actor_id, actor_role, from_status, to_status, note, occurred_at
    FROM support.ticket_events
    WHERE ticket_id = ${ticketId} AND sequence > ${expectedSequence} AND actor_id <> ${actorId} AND kind NOT IN ('grounding_read', 'charts_lookup')
    ORDER BY sequence ASC
  `,
  );
  return rows.map(eventFromPg);
}

async function insertEvent(
  tx: TransactionSql,
  input: {
    ticketId: string;
    kind: SupportTicketEventKind;
    actorId: string;
    actorRole: 'user' | 'operator';
    fromStatus?: SupportTicketStatus | null;
    toStatus?: SupportTicketStatus | null;
    note?: string | null;
  },
): Promise<SupportTicketEvent> {
  await tx`SELECT 1 FROM support.tickets WHERE id = ${input.ticketId} FOR UPDATE`;
  const rows = PgEvent.array().parse(
    await tx`
    INSERT INTO support.ticket_events (ticket_id, sequence, kind, actor_id, actor_role, from_status, to_status, note)
    SELECT
      ${input.ticketId},
      COALESCE(MAX(sequence), 0) + 1,
      ${input.kind},
      ${input.actorId},
      ${input.actorRole},
      ${input.fromStatus ?? null},
      ${input.toStatus ?? null},
      ${input.note ?? null}
    FROM support.ticket_events
    WHERE ticket_id = ${input.ticketId}
    RETURNING id, ticket_id, sequence, kind, actor_id, actor_role, from_status, to_status, note, occurred_at
  `,
  );
  return eventFromPg(rows[0]!);
}

const PgMerge = z.object({
  source_id: z.string(),
  survivor_id: z.string(),
  actor_id: z.string(),
  reason: z.string(),
  comments_moved: z.number(),
  attachments_moved: z.number(),
  merged_at: z.date(),
});
type PgMerge = z.infer<typeof PgMerge>;

function mergeFromPg(row: PgMerge): TicketMergeRecord {
  return {
    sourceId: row.source_id,
    survivorId: row.survivor_id,
    actorId: row.actor_id,
    reason: row.reason,
    commentsMoved: row.comments_moved,
    attachmentsMoved: row.attachments_moved,
    mergedAt: toIso(row.merged_at),
  };
}

export class MemorySupportStore implements SupportStore {
  private readonly tickets = new Map<string, SupportTicket>();
  private readonly comments = new Map<string, SupportComment[]>();
  private readonly events = new Map<string, SupportTicketEvent[]>();
  private readonly receipts = new Map<string, unknown>();
  private readonly ratings = new Map<string, TicketRating & { clientRequestId: string }>();
  private readonly merges = new Map<string, TicketMergeRecord>();

  private record(input: {
    ticketId: string;
    kind: SupportTicketEventKind;
    actorId: string;
    actorRole: 'user' | 'operator';
    fromStatus?: SupportTicketStatus | null;
    toStatus?: SupportTicketStatus | null;
    note?: string | null;
    at?: string;
  }): SupportTicketEvent {
    const trail = this.events.get(input.ticketId) ?? [];
    const event: SupportTicketEvent = {
      id: randomUUID(),
      ticketId: input.ticketId,
      sequence: trail.length + 1,
      kind: input.kind,
      actorId: input.actorId,
      actorRole: input.actorRole,
      fromStatus: input.fromStatus ?? null,
      toStatus: input.toStatus ?? null,
      note: input.note ?? null,
      occurredAt: input.at ?? new Date().toISOString(),
    };
    trail.push(event);
    this.events.set(input.ticketId, trail);
    return event;
  }

  async createTicket(input: CreateTicketRow): Promise<SupportTicket> {
    const now = new Date().toISOString();
    const ticket: SupportTicket = {
      id: randomUUID(),
      userId: input.userId,
      category: input.category,
      subject: input.subject,
      body: input.body,
      ...(input.messageHeaders !== undefined ? { messageHeaders: input.messageHeaders } : {}),
      status: 'open',
      assigneeId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.tickets.set(ticket.id, ticket);
    this.comments.set(ticket.id, []);
    this.events.set(ticket.id, []);
    this.record({ ticketId: ticket.id, kind: 'opened', actorId: input.userId, actorRole: 'user', at: now });
    return ticket;
  }

  async createTicketOnce(input: CreateTicketOnceRow): Promise<SupportTicket> {
    const key = this.receiptKey('support.create', input.userId, input.clientRequestId);
    const fingerprint = createFingerprint(input);
    const prior = this.receipts.get(key) as CreateReceipt | undefined;
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new Error('support.idempotency_conflict');
      return prior.ticket;
    }
    const ticket = await this.createTicket(input);
    this.receipts.set(key, { fingerprint, ticket } satisfies CreateReceipt);
    return ticket;
  }

  async listByUser(userId: string, options?: { limit?: number }): Promise<SupportTicket[]> {
    const rows = [...this.tickets.values()].filter((t) => t.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return options?.limit === undefined ? rows : rows.slice(0, options.limit);
  }

  async listAll(options?: { limit?: number }): Promise<SupportTicket[]> {
    const rows = [...this.tickets.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return options?.limit === undefined ? rows : rows.slice(0, options.limit);
  }

  async findById(ticketId: string): Promise<SupportTicket | null> {
    return this.tickets.get(ticketId) ?? null;
  }

  async addComment(input: AddCommentInput): Promise<AddCommentResult> {
    assertNoteAuthor(input);
    const ticket = this.tickets.get(input.ticketId);
    if (!ticket) return { status: 'refuse', reason: 'not_found' };
    const key =
      input.clientRequestId === undefined ? null : this.receiptKey(commentProcedure(input), input.authorId, input.clientRequestId);
    const fingerprint = commentFingerprint(input);
    const prior = key === null ? undefined : (this.receipts.get(key) as CommentReceipt | undefined);
    if (prior) {
      if (prior.fingerprint !== fingerprint) return { status: 'refuse', reason: 'idempotency_conflict' };
      return { status: 'ok', comment: receiptComment(prior.comment), ticket, reopened: false, replay: true };
    }
    if (ticket.status === 'closed' && input.authorRole === 'user') {
      return { status: 'refuse', reason: 'terminal' };
    }
    if (input.expectedSequence !== undefined) {
      const newer = newerByOthers(this.events.get(input.ticketId) ?? [], input.expectedSequence, input.authorId);
      if (newer.length > 0) return { status: 'refuse', reason: 'stale', newer };
    }
    if (input.userCap === null && input.authorRole === 'user') return { status: 'refuse', reason: 'cap_unset' };
    if (input.userCap !== undefined && input.userCap !== null && input.authorRole === 'user') {
      const mine = (this.comments.get(input.ticketId) ?? []).filter((c) => c.authorRole === 'user').length;
      if (mine >= input.userCap) return { status: 'refuse', reason: 'cap_reached' };
    }

    const now = new Date().toISOString();
    const comment: SupportComment = {
      id: randomUUID(),
      ticketId: input.ticketId,
      authorId: input.authorId,
      authorRole: input.authorRole,
      visibility: input.visibility ?? 'public',
      body: input.body,
      createdAt: now,
    };
    const list = this.comments.get(input.ticketId) ?? [];
    list.push(comment);
    this.comments.set(input.ticketId, list);
    if (key !== null) this.receipts.set(key, { fingerprint, comment } satisfies CommentReceipt);
    if (input.visibility === 'internal') return { status: 'ok', comment, ticket, reopened: false };

    const reopened = ticket.status === 'resolved' && input.authorRole === 'user';
    const resumed = (ticket.status === 'pending' || ticket.status === 'on_hold') && input.authorRole === 'user';
    const updated: SupportTicket = reopened
      ? { ...ticket, status: 'open', assigneeId: null, updatedAt: now }
      : resumed
        ? { ...ticket, status: 'open', updatedAt: now }
        : { ...ticket, updatedAt: now };
    this.tickets.set(ticket.id, updated);

    if (resumed) {
      this.record({
        ticketId: ticket.id,
        kind: 'status_changed',
        actorId: input.authorId,
        actorRole: 'user',
        fromStatus: ticket.status,
        toStatus: 'open',
        note: 'user_reply_resume',
        at: now,
      });
    }
    if (reopened) {
      this.record({
        ticketId: ticket.id,
        kind: 'status_changed',
        actorId: input.authorId,
        actorRole: 'user',
        fromStatus: 'resolved',
        toStatus: 'open',
        note: 'user_reply_reopen',
        at: now,
      });
    }
    return { status: 'ok', comment, ticket: updated, reopened };
  }

  async listComments(ticketId: string, options?: { limit?: number; withInternal?: boolean }): Promise<SupportComment[]> {
    const rows = (this.comments.get(ticketId) ?? []).filter((c) => options?.withInternal === true || c.visibility === 'public');
    return options?.limit === undefined ? rows : rows.slice(0, options.limit);
  }

  async findMergeBySource(sourceId: string): Promise<TicketMergeRecord | null> {
    return this.merges.get(sourceId) ?? null;
  }

  async setStatus(input: SetStatusInput): Promise<SetStatusResult> {
    const ticket = this.tickets.get(input.ticketId);
    if (!ticket) return { status: 'refuse', reason: 'not_found' };
    if (input.expectedSequence !== undefined) {
      const newer = newerByOthers(this.events.get(input.ticketId) ?? [], input.expectedSequence, input.operatorId);
      if (newer.length > 0) return { status: 'refuse', reason: 'stale', newer };
    }

    const settle = settlementRefusal({
      toStatus: input.status,
      category: ticket.category,
      note: input.note,
      reasons: [],
    });
    if (settle) return settle;

    const check = checkTransition(ticket.status, input.status);
    if (check.status === 'refuse') {
      return { status: 'refuse', reason: check.reason === 'same_status' ? 'same_status' : 'illegal_transition' };
    }

    const now = new Date().toISOString();
    const updated: SupportTicket = { ...ticket, status: input.status, updatedAt: now };
    this.tickets.set(input.ticketId, updated);
    this.record({
      ticketId: input.ticketId,
      kind: 'status_changed',
      actorId: input.operatorId,
      actorRole: 'operator',
      fromStatus: ticket.status,
      toStatus: input.status,
      note: input.note ?? null,
      at: now,
    });
    return { status: 'ok', ticket: updated };
  }

  private receiptKey(procedure: string, actorId: string, clientRequestId: string): string {
    return `${procedure}\0${actorId}\0${clientRequestId}`;
  }

  async readReceipt(procedure: string, actorId: string, clientRequestId: string): Promise<unknown | null> {
    return this.receipts.get(this.receiptKey(procedure, actorId, clientRequestId)) ?? null;
  }

  async closeByOwner(input: { userId: string; ticketId: string; clientRequestId: string }): Promise<CloseByOwnerResult> {
    const stored = this.receipts.get(this.receiptKey('support.close', input.userId, input.clientRequestId));
    if (stored) return stored as CloseByOwnerResult;

    const ticket = this.tickets.get(input.ticketId);
    if (!ticket || ticket.userId !== input.userId) return { status: 'refuse', reason: 'not_found' };

    const settle = settlementRefusal({ toStatus: 'closed', category: ticket.category, note: null, reasons: [] });
    if (settle) return settle;

    const check = checkTransition(ticket.status, 'closed');
    if (check.status === 'refuse') {
      return { status: 'refuse', reason: check.reason === 'same_status' ? 'same_status' : 'illegal_transition' };
    }

    const now = new Date().toISOString();
    const updated: SupportTicket = { ...ticket, status: 'closed', updatedAt: now };
    this.tickets.set(ticket.id, updated);
    this.record({
      ticketId: ticket.id,
      kind: 'status_changed',
      actorId: input.userId,
      actorRole: 'user',
      fromStatus: ticket.status,
      toStatus: 'closed',
      note: null,
      at: now,
    });
    const ok: CloseByOwnerResult = { status: 'ok', ticket: updated };
    this.receipts.set(this.receiptKey('support.close', input.userId, input.clientRequestId), ok);
    return ok;
  }

  async rateByOwner(input: {
    userId: string;
    ticketId: string;
    score: number;
    note?: string | null;
    clientRequestId: string;
  }): Promise<RateByOwnerResult> {
    const stored = this.receipts.get(this.receiptKey('support.rate', input.userId, input.clientRequestId));
    if (stored) return stored as RateByOwnerResult;

    const ticket = this.tickets.get(input.ticketId);
    if (!ticket || ticket.userId !== input.userId) return { status: 'refuse', reason: 'not_found' };

    const existing = this.ratings.get(input.ticketId);
    if (existing) {
      if (existing.clientRequestId === input.clientRequestId) {
        const ok: RateByOwnerResult = { status: 'ok', rating: existing };
        return ok;
      }
      return { status: 'refuse', reason: 'already_rated' };
    }

    if (ticket.status !== 'resolved' && ticket.status !== 'closed') return { status: 'refuse', reason: 'status' };
    if (!Number.isInteger(input.score) || input.score < RATING_SCORE_MIN || input.score > RATING_SCORE_MAX) {
      return { status: 'refuse', reason: 'score' };
    }
    const note = input.note ?? null;
    if (note != null && note.length > RATING_NOTE_MAX) return { status: 'refuse', reason: 'note' };

    const rating: TicketRating & { clientRequestId: string } = {
      ticketId: input.ticketId,
      userId: input.userId,
      score: input.score,
      note,
      createdAt: new Date().toISOString(),
      clientRequestId: input.clientRequestId,
    };
    this.ratings.set(input.ticketId, rating);
    const ok: RateByOwnerResult = { status: 'ok', rating };
    this.receipts.set(this.receiptKey('support.rate', input.userId, input.clientRequestId), ok);
    return ok;
  }

  async readRating(input: { userId: string; ticketId: string; asOperator: boolean }): Promise<ReadRatingResult> {
    const ticket = this.tickets.get(input.ticketId);
    if (!ticket) return { status: 'refuse', reason: 'not_found' };
    if (!input.asOperator && ticket.userId !== input.userId) return { status: 'refuse', reason: 'not_found' };
    const rating = this.ratings.get(input.ticketId) ?? null;
    return { status: 'ok', rating };
  }
}

function storedObject<T>() {
  return z.custom<T>((value) => typeof value === 'object' && value !== null);
}

const IntCountRow = z.object({ n: z.number() });
const CreateReceiptRow = z.object({ result: z.object({ fingerprint: z.string(), ticket: storedObject<SupportTicket>() }) });
const CommentReceiptRow = z.object({ result: z.object({ fingerprint: z.string(), comment: storedObject<SupportComment>() }) });
const AnyReceiptRow = z.object({ result: z.unknown() });
const CloseReceiptRow = z.object({ result: storedObject<CloseByOwnerResult>() });
const RateReceiptRow = z.object({ result: storedObject<RateByOwnerResult>() });
const TicketStatusCategoryRow = z.object({ status: supportTicketStatusSchema, category: supportTicketCategorySchema });
const TicketOwnerRow = z.object({ user_id: z.string() });
const CaseReasonRow = z.object({ reason: supportEscalationReasonSchema });

const DEFAULT_KB_CACHE_MS = 10_000;

export interface PostgresSupportStoreOptions {
  readonly kbCacheMs?: number;
  readonly nowMs?: () => number;
}

export class PostgresSupportStore implements SupportStore {
  private readonly kbCacheMs: number;
  private readonly nowMs: () => number;

  constructor(
    private readonly sql: Sql,
    options?: PostgresSupportStoreOptions,
  ) {
    this.kbCacheMs = options?.kbCacheMs ?? DEFAULT_KB_CACHE_MS;
    this.nowMs = options?.nowMs ?? Date.now;
  }

  async createTicket(input: CreateTicketRow): Promise<SupportTicket> {
    return this.sql.begin(async (tx) => insertTicketWithOpened(tx, input));
  }

  async createTicketOnce(input: CreateTicketOnceRow): Promise<SupportTicket> {
    const fingerprint = createFingerprint(input);
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`support.create:${input.userId.length}:${input.userId}:${input.clientRequestId}`}, 0))`;
      const prior = CreateReceiptRow.array().parse(
        await tx`
        SELECT result FROM support.write_receipts
        WHERE procedure = 'support.create' AND actor_id = ${input.userId} AND client_request_id = ${input.clientRequestId}
        LIMIT 1
      `,
      );
      if (prior[0]) {
        if (prior[0].result.fingerprint !== fingerprint) throw new Error('support.idempotency_conflict');
        return prior[0].result.ticket;
      }
      const ticket = await insertTicketWithOpened(tx, input);
      await tx`
        INSERT INTO support.write_receipts (procedure, actor_id, client_request_id, result)
        VALUES ('support.create', ${input.userId}, ${input.clientRequestId}, ${tx.json({ fingerprint, ticket } as never)})
      `;
      return ticket;
    });
  }

  async listByUser(userId: string, options?: { limit?: number }): Promise<SupportTicket[]> {
    const rows =
      options?.limit === undefined
        ? PgTicket.array().parse(
            await this.sql`
            SELECT id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
            FROM support.tickets
            WHERE user_id = ${userId}
            ORDER BY created_at DESC
          `,
          )
        : PgTicket.array().parse(
            await this.sql`
            SELECT id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
            FROM support.tickets
            WHERE user_id = ${userId}
            ORDER BY created_at DESC
            LIMIT ${options.limit}
          `,
          );
    return rows.map(ticketFromPg);
  }

  async listAll(options?: { limit?: number }): Promise<SupportTicket[]> {
    const rows =
      options?.limit === undefined
        ? PgTicket.array().parse(
            await this.sql`
            SELECT id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
            FROM support.tickets
            ORDER BY created_at DESC
          `,
          )
        : PgTicket.array().parse(
            await this.sql`
            SELECT id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
            FROM support.tickets
            ORDER BY created_at DESC
            LIMIT ${options.limit}
          `,
          );
    return rows.map(ticketFromPg);
  }

  async findById(ticketId: string): Promise<SupportTicket | null> {
    const rows = PgTicket.array().parse(
      await this.sql`
      SELECT id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
      FROM support.tickets
      WHERE id = ${ticketId}
      LIMIT 1
    `,
    );
    return rows[0] ? ticketFromPg(rows[0]) : null;
  }

  async addComment(input: AddCommentInput): Promise<AddCommentResult> {
    assertNoteAuthor(input);
    const procedure = commentProcedure(input);
    return this.sql.begin(async (tx): Promise<AddCommentResult> => {
      const locked = PgTicket.array().parse(
        await tx`
        SELECT id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
        FROM support.tickets
        WHERE id = ${input.ticketId}
        FOR UPDATE
      `,
      );
      if (!locked[0]) return { status: 'refuse', reason: 'not_found' };
      const existing = ticketFromPg(locked[0]);
      const fingerprint = commentFingerprint(input);
      if (input.clientRequestId !== undefined) {
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`${procedure}:${input.authorId.length}:${input.authorId}:${input.clientRequestId}`}, 0))`;
        const prior = CommentReceiptRow.array().parse(
          await tx`
          SELECT result FROM support.write_receipts
          WHERE procedure = ${procedure} AND actor_id = ${input.authorId} AND client_request_id = ${input.clientRequestId}
          LIMIT 1
        `,
        );
        if (prior[0]) {
          if (prior[0].result.fingerprint !== fingerprint) return { status: 'refuse', reason: 'idempotency_conflict' };
          return { status: 'ok', comment: receiptComment(prior[0].result.comment), ticket: existing, reopened: false, replay: true };
        }
      }
      if (existing.status === 'closed' && input.authorRole === 'user') {
        return { status: 'refuse', reason: 'terminal' };
      }
      if (input.expectedSequence !== undefined) {
        const newer = await pgNewerByOthers(tx, input.ticketId, input.expectedSequence, input.authorId);
        if (newer.length > 0) return { status: 'refuse', reason: 'stale', newer };
      }
      if (input.userCap === null && input.authorRole === 'user') return { status: 'refuse', reason: 'cap_unset' };
      if (input.userCap !== undefined && input.userCap !== null && input.authorRole === 'user') {
        const counted = IntCountRow.array().parse(
          await tx`
          SELECT count(*)::int AS n FROM support.comments WHERE ticket_id = ${input.ticketId} AND author_role = 'user'
        `,
        );
        if ((counted[0]?.n ?? 0) >= input.userCap) return { status: 'refuse', reason: 'cap_reached' };
      }

      const comments = PgComment.array().parse(
        await tx`
        INSERT INTO support.comments (ticket_id, author_id, author_role, visibility, body)
        VALUES (${input.ticketId}, ${input.authorId}, ${input.authorRole}, ${input.visibility ?? 'public'}, ${input.body})
        RETURNING id, ticket_id, author_id, author_role, visibility, body, created_at
      `,
      );
      if (input.clientRequestId !== undefined) {
        const receipt: CommentReceipt = { fingerprint, comment: commentFromPg(comments[0]!) };
        await tx`
          INSERT INTO support.write_receipts (procedure, actor_id, client_request_id, result)
          VALUES (${procedure}, ${input.authorId}, ${input.clientRequestId}, ${tx.json(receipt as never)})
        `;
      }
      if (input.visibility === 'internal') return { status: 'ok', comment: commentFromPg(comments[0]!), ticket: existing, reopened: false };

      const reopened = existing.status === 'resolved' && input.authorRole === 'user';
      const resumed = (existing.status === 'pending' || existing.status === 'on_hold') && input.authorRole === 'user';
      const rows = reopened
        ? PgTicket.array().parse(
            await tx`
            UPDATE support.tickets
            SET status = 'open', assignee_id = NULL, updated_at = now()
            WHERE id = ${input.ticketId}
            RETURNING id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
          `,
          )
        : resumed
          ? PgTicket.array().parse(
              await tx`
            UPDATE support.tickets
            SET status = 'open', updated_at = now()
            WHERE id = ${input.ticketId}
            RETURNING id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
          `,
            )
          : PgTicket.array().parse(
              await tx`
            UPDATE support.tickets
            SET updated_at = now()
            WHERE id = ${input.ticketId}
            RETURNING id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
          `,
            );
      if (!rows[0]) return { status: 'refuse', reason: 'not_found' };

      if (resumed) {
        await insertEvent(tx, {
          ticketId: input.ticketId,
          kind: 'status_changed',
          actorId: input.authorId,
          actorRole: 'user',
          fromStatus: existing.status,
          toStatus: 'open',
          note: 'user_reply_resume',
        });
      }
      if (reopened) {
        await insertEvent(tx, {
          ticketId: input.ticketId,
          kind: 'status_changed',
          actorId: input.authorId,
          actorRole: 'user',
          fromStatus: 'resolved',
          toStatus: 'open',
          note: 'user_reply_reopen',
        });
      }

      return {
        status: 'ok',
        comment: commentFromPg(comments[0]!),
        ticket: ticketFromPg(rows[0]),
        reopened,
      };
    });
  }

  async listComments(ticketId: string, options?: { limit?: number; withInternal?: boolean }): Promise<SupportComment[]> {
    const withInternal = options?.withInternal === true;
    const rows =
      options?.limit === undefined
        ? PgComment.array().parse(
            await this.sql`
            SELECT id, ticket_id, author_id, author_role, visibility, body, created_at
            FROM support.comments
            WHERE ticket_id = ${ticketId} AND (visibility = 'public' OR ${withInternal})
            ORDER BY created_at ASC
          `,
          )
        : PgComment.array().parse(
            await this.sql`
            SELECT id, ticket_id, author_id, author_role, visibility, body, created_at
            FROM support.comments
            WHERE ticket_id = ${ticketId} AND (visibility = 'public' OR ${withInternal})
            ORDER BY created_at ASC
            LIMIT ${options.limit}
          `,
          );
    return rows.map(commentFromPg);
  }

  async findMergeBySource(sourceId: string): Promise<TicketMergeRecord | null> {
    const rows = PgMerge.array().parse(
      await this.sql`
      SELECT source_id, survivor_id, actor_id, reason, comments_moved, attachments_moved, merged_at
      FROM support.ticket_merges WHERE source_id = ${sourceId}
    `,
    );
    return rows[0] ? mergeFromPg(rows[0]) : null;
  }

  async setStatus(input: SetStatusInput): Promise<SetStatusResult> {
    return this.sql.begin(async (tx): Promise<SetStatusResult> => {
      const current = TicketStatusCategoryRow.array().parse(
        await tx`
        SELECT status, category FROM support.tickets WHERE id = ${input.ticketId} FOR UPDATE
      `,
      );
      const from = current[0]?.status;
      const category = current[0]?.category;
      if (!from || !category) return { status: 'refuse', reason: 'not_found' };
      if (input.expectedSequence !== undefined) {
        const newer = await pgNewerByOthers(tx, input.ticketId, input.expectedSequence, input.operatorId);
        if (newer.length > 0) return { status: 'refuse', reason: 'stale', newer };
      }

      const reasonRows = CaseReasonRow.array().parse(
        await tx`
        SELECT reason FROM support.case_files WHERE ticket_id = ${input.ticketId}
      `,
      );
      const settle = settlementRefusal({
        toStatus: input.status,
        category,
        note: input.note,
        reasons: reasonRows.map((row) => row.reason),
      });
      if (settle) return settle;

      const check = checkTransition(from, input.status);
      if (check.status === 'refuse') {
        return { status: 'refuse', reason: check.reason === 'same_status' ? 'same_status' : 'illegal_transition' };
      }

      const rows = PgTicket.array().parse(
        await tx`
        UPDATE support.tickets
        SET status = ${input.status}, updated_at = now()
        WHERE id = ${input.ticketId}
        RETURNING id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
      `,
      );
      if (!rows[0]) return { status: 'refuse', reason: 'not_found' };

      await insertEvent(tx, {
        ticketId: input.ticketId,
        kind: 'status_changed',
        actorId: input.operatorId,
        actorRole: 'operator',
        fromStatus: from,
        toStatus: input.status,
        note: input.note ?? null,
      });

      return { status: 'ok', ticket: ticketFromPg(rows[0]) };
    });
  }

  async readReceipt(procedure: string, actorId: string, clientRequestId: string): Promise<unknown | null> {
    const rows = AnyReceiptRow.array().parse(
      await this.sql`
      SELECT result FROM support.write_receipts
      WHERE procedure = ${procedure} AND actor_id = ${actorId} AND client_request_id = ${clientRequestId}
      LIMIT 1
    `,
    );
    return rows[0]?.result ?? null;
  }

  async closeByOwner(input: { userId: string; ticketId: string; clientRequestId: string }): Promise<CloseByOwnerResult> {
    return this.sql.begin(async (tx): Promise<CloseByOwnerResult> => {
      const locked = PgTicket.array().parse(
        await tx`
        SELECT id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
        FROM support.tickets
        WHERE id = ${input.ticketId}
        FOR UPDATE
      `,
      );
      const prior = CloseReceiptRow.array().parse(
        await tx`
        SELECT result FROM support.write_receipts
        WHERE procedure = 'support.close' AND actor_id = ${input.userId} AND client_request_id = ${input.clientRequestId}
        LIMIT 1
      `,
      );
      if (prior[0]) return prior[0].result;

      if (!locked[0] || locked[0].user_id !== input.userId) return { status: 'refuse', reason: 'not_found' };
      const ticket = ticketFromPg(locked[0]);
      const reasonRows = CaseReasonRow.array().parse(
        await tx`
        SELECT reason FROM support.case_files WHERE ticket_id = ${input.ticketId}
      `,
      );
      const settle = settlementRefusal({
        toStatus: 'closed',
        category: ticket.category,
        note: null,
        reasons: reasonRows.map((row) => row.reason),
      });
      if (settle) return settle;

      const check = checkTransition(ticket.status, 'closed');
      if (check.status === 'refuse') {
        return { status: 'refuse', reason: check.reason === 'same_status' ? 'same_status' : 'illegal_transition' };
      }

      const rows = PgTicket.array().parse(
        await tx`
        UPDATE support.tickets
        SET status = 'closed', updated_at = now()
        WHERE id = ${input.ticketId}
        RETURNING id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
      `,
      );
      if (!rows[0]) return { status: 'refuse', reason: 'not_found' };
      await insertEvent(tx, {
        ticketId: input.ticketId,
        kind: 'status_changed',
        actorId: input.userId,
        actorRole: 'user',
        fromStatus: ticket.status,
        toStatus: 'closed',
        note: null,
      });
      const ok: CloseByOwnerResult = { status: 'ok', ticket: ticketFromPg(rows[0]) };
      await tx`
        INSERT INTO support.write_receipts (procedure, actor_id, client_request_id, result)
        VALUES ('support.close', ${input.userId}, ${input.clientRequestId}, ${tx.json(ok as never)})
      `;
      return ok;
    });
  }

  async rateByOwner(input: {
    userId: string;
    ticketId: string;
    score: number;
    note?: string | null;
    clientRequestId: string;
  }): Promise<RateByOwnerResult> {
    return this.sql.begin(async (tx): Promise<RateByOwnerResult> => {
      const locked = PgTicket.array().parse(
        await tx`
        SELECT id, user_id, category, subject, body, message_headers, status, assignee_id, created_at, updated_at
        FROM support.tickets
        WHERE id = ${input.ticketId}
        FOR UPDATE
      `,
      );
      const prior = RateReceiptRow.array().parse(
        await tx`
        SELECT result FROM support.write_receipts
        WHERE procedure = 'support.rate' AND actor_id = ${input.userId} AND client_request_id = ${input.clientRequestId}
        LIMIT 1
      `,
      );
      if (prior[0]) return prior[0].result;
      if (!locked[0] || locked[0].user_id !== input.userId) return { status: 'refuse', reason: 'not_found' };

      const existing = PgRating.array().parse(
        await tx`
        SELECT ticket_id, user_id, score, note, created_at, client_request_id
        FROM support.ticket_ratings
        WHERE ticket_id = ${input.ticketId}
        LIMIT 1
      `,
      );
      if (existing[0]) {
        if (existing[0].client_request_id === input.clientRequestId) {
          return { status: 'ok', rating: ratingFromPg(existing[0]) };
        }
        return { status: 'refuse', reason: 'already_rated' };
      }

      if (locked[0].status !== 'resolved' && locked[0].status !== 'closed') return { status: 'refuse', reason: 'status' };
      if (!Number.isInteger(input.score) || input.score < RATING_SCORE_MIN || input.score > RATING_SCORE_MAX) {
        return { status: 'refuse', reason: 'score' };
      }
      const note = input.note ?? null;
      if (note != null && note.length > RATING_NOTE_MAX) return { status: 'refuse', reason: 'note' };

      const rows = PgRating.array().parse(
        await tx`
        INSERT INTO support.ticket_ratings (ticket_id, user_id, score, note, client_request_id)
        VALUES (${input.ticketId}, ${input.userId}, ${input.score}, ${note}, ${input.clientRequestId})
        RETURNING ticket_id, user_id, score, note, created_at, client_request_id
      `,
      );
      const ok: RateByOwnerResult = { status: 'ok', rating: ratingFromPg(rows[0]!) };
      await tx`
        INSERT INTO support.write_receipts (procedure, actor_id, client_request_id, result)
        VALUES ('support.rate', ${input.userId}, ${input.clientRequestId}, ${tx.json(ok as never)})
      `;
      return ok;
    });
  }

  async readRating(input: { userId: string; ticketId: string; asOperator: boolean }): Promise<ReadRatingResult> {
    const ticket = TicketOwnerRow.array().parse(
      await this.sql`
      SELECT user_id FROM support.tickets WHERE id = ${input.ticketId} LIMIT 1
    `,
    );
    if (!ticket[0]) return { status: 'refuse', reason: 'not_found' };
    if (!input.asOperator && ticket[0].user_id !== input.userId) return { status: 'refuse', reason: 'not_found' };
    const rows = PgRating.array().parse(
      await this.sql`
      SELECT ticket_id, user_id, score, note, created_at, client_request_id
      FROM support.ticket_ratings
      WHERE ticket_id = ${input.ticketId}
      LIMIT 1
    `,
    );
    return { status: 'ok', rating: rows[0] ? ratingFromPg(rows[0]) : null };
  }
}

const PgRating = z.object({
  ticket_id: z.string(),
  user_id: z.string(),
  score: z.number(),
  note: z.string().nullable(),
  created_at: z.date(),
  client_request_id: z.string(),
});
type PgRating = z.infer<typeof PgRating>;

function ratingFromPg(row: PgRating): TicketRating {
  return {
    ticketId: row.ticket_id,
    userId: row.user_id,
    score: Number(row.score),
    note: row.note,
    createdAt: toIso(row.created_at),
  };
}
