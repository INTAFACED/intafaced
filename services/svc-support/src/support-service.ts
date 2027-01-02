import { MemoryResponseTargetBook, type ResponseTargetBook } from './response-targets.js';
import { AuthError, requireScope, type Principal } from '@intafaced/auth';
import {
  SUPPORT_CATEGORY_ROUTES,
  SUPPORT_FRAUD_REPORT_KEY_REQUIRED,
  SUPPORT_FRAUD_ROUTE_MISSING,
  SUPPORT_FRAUD_ROUTE_UNSET,
  supportLabelSchema,
  supportTicketCategorySchema,
  type SupportTicketCategory,
} from '@intafaced/contracts/support';
import { supportMacroUnfilled } from '@intafaced/contracts/support-macros';
import type {
  CreateTicketInput,
  SupportComment,
  SupportContract,
  SupportTicket,
  SupportTicketEvent,
  SupportTicketStatus,
  SupportViewSort,
} from '@intafaced/contracts';
import { MemoryStaffBook, type StaffBook, type StaffMember, type StaffRole } from './desk-staff.js';
import {
  OperatorQueueLimitUnsetError,
  QUEUE_LIST_LIMIT_UNSET,
  assertOperatorQueueLimit as publishedOperatorQueueLimit,
  buildOperatorQueue,
  rankOperatorQueue,
  type QueueEntry,
  type QueueResult,
} from './operator-queue.js';
import {
  ViewError,
  filterMatches,
  orderFacts,
  parseDeskFilter,
  parseDeskSort,
  searchHits,
  type DeskFact,
  type DeskFilter,
} from './desk-views.js';
import { SUPPORT_SETTLE_REFUSE, checkSupportSettlement, type SupportForbiddenSettlementAct } from './settlement-refuse.js';
import { MemorySupportStore, type SupportStore, type TicketRating } from './store.js';
import { MemoryLifecycleBook, type LifecycleBook } from './ticket-lifecycle.js';
import { MemoryRatingRequestBook, RatingRequestOutbox } from './rating-request.js';
import { MemoryPropertiesBook, type PropertiesBook } from './desk-properties.js';
import { MemoryGroupBook, deskCanSee, type DeskGroup, type DeskViewer, type GroupBook, type GroupLogEntry } from './desk-groups.js';
import { withSupportSpan } from './tracing.js';
import { findCommentSecret, SUPPORT_COMMENT_SECRET_REFUSED } from './comment-secrets.js';

const SUPPORT_COMMENT_CAP_KEY = 'support.comment_cap';

export function refuseCommentSecret(body: string): void {
  const found = findCommentSecret(body);
  if (found) throw new SupportError(`the comment holds a ${found.replace('_', ' ')}`, SUPPORT_COMMENT_SECRET_REFUSED);
}

export class SupportError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly missingKey?: string,
  ) {
    super(message);
    this.name = 'SupportError';
  }
}

function isFinished(status: SupportTicket['status']): boolean {
  return status === 'resolved' || status === 'closed';
}

function staleTicket(newer: readonly SupportTicketEvent[]): SupportError {
  const last = newer[newer.length - 1]!;
  return new SupportError(
    `the request changed since you opened it: ${newer.length} newer trail row(s), last #${last.sequence}`,
    'support.stale_ticket',
  );
}

function ticketNotFound(): SupportError {
  return new SupportError('ticket not found', 'support.not_found');
}

function assertOperatorQueueLimit(limit: number | undefined): number {
  try {
    return publishedOperatorQueueLimit(limit);
  } catch (err) {
    if (err instanceof OperatorQueueLimitUnsetError) {
      throw new SupportError('operator queue list limit unset', QUEUE_LIST_LIMIT_UNSET);
    }
    throw err;
  }
}

const LIST_ALL_LIMIT_UNSET = 'support.list_all_limit_unset' as const;

const LIST_ALL_LIMIT_MAX = 500;

function assertListAllTicketsLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new SupportError('operator listAll limit unset', LIST_ALL_LIMIT_UNSET);
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new SupportError('operator listAll limit unset', LIST_ALL_LIMIT_UNSET);
  }
  return Math.min(LIST_ALL_LIMIT_MAX, n);
}

const LIST_MINE_LIMIT_UNSET = 'support.list_mine_limit_unset' as const;

const LIST_MINE_LIMIT_MAX = LIST_ALL_LIMIT_MAX;

function assertListMineTicketsLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new SupportError('listMine limit unset', LIST_MINE_LIMIT_UNSET);
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new SupportError('listMine limit unset', LIST_MINE_LIMIT_UNSET);
  }
  return Math.min(LIST_MINE_LIMIT_MAX, n);
}

const LIST_COMMENTS_LIMIT_UNSET = 'support.list_comments_limit_unset' as const;

const LIST_COMMENTS_LIMIT_MAX = LIST_ALL_LIMIT_MAX;

function assertListCommentsLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new SupportError('listComments limit unset', LIST_COMMENTS_LIMIT_UNSET);
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new SupportError('listComments limit unset', LIST_COMMENTS_LIMIT_UNSET);
  }
  return Math.min(LIST_COMMENTS_LIMIT_MAX, n);
}

export class SupportService implements SupportContract {
  constructor(
    private readonly store: SupportStore = new MemorySupportStore(),
    private readonly staff: StaffBook = new MemoryStaffBook(),
    private readonly now: () => Date = () => new Date(),
    private readonly groups: GroupBook = new MemoryGroupBook(),
    private readonly allGroupsRoles: readonly StaffRole[] = [],
    private readonly properties: PropertiesBook = new MemoryPropertiesBook(),
    private readonly lifecycle: LifecycleBook = new MemoryLifecycleBook(),
    private readonly ratingRequests: RatingRequestOutbox = new RatingRequestOutbox(new MemoryRatingRequestBook(), async () => null),
    private readonly commentCap: number | null = null,
    private readonly fraudGroupName: string | null = null,
  ) {}

  async categories(): Promise<{ categories: readonly { id: SupportTicketCategory; refusal: string | null }[] }> {
    const fraud = await this.fraudRoute();
    return {
      categories: supportTicketCategorySchema.options.map((id) => ({
        id,
        refusal: SUPPORT_CATEGORY_ROUTES[id] === 'compliance' && 'refusal' in fraud ? fraud.refusal : null,
      })),
    };
  }

  private async fraudRoute(): Promise<
    { groupId: string } | { refusal: typeof SUPPORT_FRAUD_ROUTE_UNSET | typeof SUPPORT_FRAUD_ROUTE_MISSING }
  > {
    if (this.fraudGroupName === null) return { refusal: SUPPORT_FRAUD_ROUTE_UNSET };
    const group = (await this.groups.list()).find((row) => row.name === this.fraudGroupName);
    return group ? { groupId: group.id } : { refusal: SUPPORT_FRAUD_ROUTE_MISSING };
  }

  private async deskScope(viewerId: string): Promise<{ viewer: DeskViewer; grouped: Map<string, string> } | null> {
    if ((await this.groups.list()).length === 0) return null;
    const member = await this.staff.get(viewerId);
    return {
      viewer: { userId: viewerId, role: member?.role ?? null, groupIds: await this.groups.groupsOfUser(viewerId) },
      grouped: await this.groups.groupedTickets(),
    };
  }

  private async visibleTickets(viewerId: string | undefined, tickets: SupportTicket[]): Promise<SupportTicket[]> {
    if (viewerId === undefined) return tickets;
    const scope = await this.deskScope(viewerId);
    if (!scope) return tickets;
    return tickets.filter((t) => deskCanSee(scope.viewer, t, scope.grouped.get(t.id) ?? null, this.allGroupsRoles));
  }

  async assertDeskVisible(viewerId: string, ticketId: string, hidden: () => Error = ticketNotFound): Promise<void> {
    const ticket = await this.store.findById(ticketId);
    if (ticket && (await this.visibleTickets(viewerId, [ticket])).length === 0) throw hidden();
  }

  async deskScopeSummary(viewerId: string): Promise<{
    restricted: boolean;
    groups: { id: string; name: string }[];
    seesAllGroups: boolean;
  }> {
    const all = await this.groups.list();
    if (all.length === 0) return { restricted: false, groups: [], seesAllGroups: true };
    const member = await this.staff.get(viewerId);
    const seesAllGroups = member !== null && this.allGroupsRoles.includes(member.role);
    const mine = new Set(await this.groups.groupsOfUser(viewerId));
    return {
      restricted: true,
      groups: all.filter((g) => seesAllGroups || mine.has(g.id)).map((g) => ({ id: g.id, name: g.name })),
      seesAllGroups,
    };
  }

  async listGroups(): Promise<DeskGroup[]> {
    return this.groups.list();
  }

  private async requireLead(actorId: string, message = 'only a lead can change desk groups'): Promise<void> {
    const actor = await this.staff.get(actorId);
    if (actor?.role !== 'lead') throw new SupportError(message, 'support.not_lead');
  }

  async saveGroup(input: { actorId: string; groupId?: string; name: string; idempotencyKey: string }): Promise<DeskGroup> {
    await this.requireLead(input.actorId);
    return this.withIdempotency(`group.save:${input.idempotencyKey}`, `${input.actorId}:${input.groupId ?? ''}:${input.name}`, async () => {
      try {
        const saved = await this.groups.save({
          id: input.groupId,
          name: input.name.trim(),
          by: input.actorId,
          at: this.now().toISOString(),
        });
        if (!saved) throw new SupportError('no such group', 'support.group_unknown');
        return saved;
      } catch (err) {
        if (err instanceof Error && err.message === 'support.group_name_taken') {
          throw new SupportError('a group with that name exists', 'support.group_name_taken');
        }
        throw err;
      }
    });
  }

  async addGroupMember(input: { actorId: string; groupId: string; userId: string }): Promise<DeskGroup> {
    await this.requireLead(input.actorId);
    if (!(await this.staff.get(input.userId))) throw new SupportError('that person is not on the desk staff', 'support.not_staff');
    const result = await this.groups.addMember({ ...input, by: input.actorId, at: this.now().toISOString() });
    if (result === 'unknown_group') throw new SupportError('no such group', 'support.group_unknown');
    if (result === 'duplicate') throw new SupportError('already a member of that group', 'support.group_member_duplicate');
    return (await this.groups.get(input.groupId))!;
  }

  async removeGroupMember(input: { actorId: string; groupId: string; userId: string }): Promise<DeskGroup> {
    await this.requireLead(input.actorId);
    const result = await this.groups.removeMember({ ...input, by: input.actorId, at: this.now().toISOString() });
    if (result === 'unknown_group') throw new SupportError('no such group', 'support.group_unknown');
    return (await this.groups.get(input.groupId))!;
  }

  async setTicketGroup(input: {
    actorId: string;
    ticketId: string;
    groupId: string | null;
  }): Promise<{ ticketId: string; groupId: string | null }> {
    await this.requireLead(input.actorId);
    await this.assertDeskVisible(input.actorId, input.ticketId);
    if (!(await this.store.findById(input.ticketId))) throw ticketNotFound();
    const result = await this.groups.setTicketGroup({ ...input, by: input.actorId, at: this.now().toISOString() });
    if (result === 'unknown_group') throw new SupportError('no such group', 'support.group_unknown');
    return { ticketId: input.ticketId, groupId: input.groupId };
  }

  private async withIdempotency<T>(key: string, fingerprint: string, run: () => Promise<T>): Promise<T> {
    let phase: 'new' | 'replay';
    try {
      phase = await this.staff.begin(key, fingerprint);
    } catch (err) {
      if (err instanceof Error && err.message === 'support.idempotency_conflict') {
        throw new SupportError('idempotency key was already used for a different command', 'support.idempotency_conflict');
      }
      throw err;
    }
    if (phase === 'replay') {
      const prior = await this.staff.read<T>(key);
      if (!prior) throw new SupportError('that command is still in progress', 'support.idempotency_conflict');
      return prior;
    }
    let value: T;
    try {
      value = await run();
    } catch (err) {
      if (err instanceof SupportError) await this.staff.release(key, fingerprint);
      throw err;
    }
    await this.staff.save(key, value);
    return value;
  }

  async createTicket(input: { userId: string } & CreateTicketInput): Promise<SupportTicket> {
    return withSupportSpan('support.createTicket', { op: 'createTicket' }, async (span) => {
      refuseCommentSecret(`${input.subject}\n${input.body}`);
      if (input.messageHeaders !== undefined && input.category !== 'phishing') {
        throw new SupportError('message headers belong to a phishing report only', 'support.headers_not_allowed');
      }
      const compliance = SUPPORT_CATEGORY_ROUTES[input.category] === 'compliance';
      if (compliance && input.clientRequestId === undefined)
        throw new SupportError('a fraud report needs a request key', SUPPORT_FRAUD_REPORT_KEY_REQUIRED);
      const replay =
        compliance && input.clientRequestId !== undefined
          ? (await this.store.readReceipt('support.create', input.userId, input.clientRequestId)) !== null
          : false;
      const route = compliance ? await this.fraudRoute() : null;
      if (route && 'refusal' in route && !replay)
        throw new SupportError(
          route.refusal === SUPPORT_FRAUD_ROUTE_UNSET ? 'fraud reports have no group set' : 'the fraud report group does not exist',
          route.refusal,
        );
      if (input.followsTicketId !== undefined) {
        const followed = await this.store.findById(input.followsTicketId);
        if (!followed || followed.userId !== input.userId || followed.status !== 'closed') {
          throw new SupportError('a follow-up needs one of your own closed requests', 'support.follow_up_invalid');
        }
      }
      const row = {
        userId: input.userId,
        category: input.category,
        subject: input.subject,
        body: input.body,
        ...(input.messageHeaders !== undefined ? { messageHeaders: input.messageHeaders } : {}),
      };
      let ticket: SupportTicket;
      try {
        ticket =
          input.clientRequestId !== undefined
            ? await this.store.createTicketOnce({ ...row, clientRequestId: input.clientRequestId })
            : await this.store.createTicket(row);
      } catch (err) {
        if (err instanceof Error && err.message === 'support.idempotency_conflict') {
          throw new SupportError('idempotency key was already used for a different request', 'support.idempotency_conflict');
        }
        throw err;
      }
      if (input.followsTicketId !== undefined) {
        await this.lifecycle.linkFollowUp(ticket.id, input.followsTicketId, ticket.createdAt);
      }
      const ungrouped = route !== null && (await this.groups.groupOfTicket(ticket.id)) === null;
      if (ungrouped && 'refusal' in route) throw new SupportError('the fraud report has not reached its group', route.refusal);
      if (ungrouped && 'groupId' in route) {
        const grouped = await this.groups.setTicketGroup({
          ticketId: ticket.id,
          groupId: route.groupId,
          by: 'support:fraud-route',
          at: ticket.createdAt,
        });
        if (grouped === 'unknown_group') throw new SupportError('the fraud report group does not exist', SUPPORT_FRAUD_ROUTE_MISSING);
      }
      await this.responseTargetBook.startClock(ticket.id, ticket.createdAt, await this.responseTargetBook.policy());
      span.setAttribute('intafaced.support.ticket_id', ticket.id);
      return ticket;
    });
  }

  async listMyTickets(input: { userId: string; limit?: number }): Promise<SupportTicket[]> {
    return withSupportSpan('support.listMyTickets', { op: 'listMyTickets' }, async () => {
      const limit = assertListMineTicketsLimit(input.limit);
      return this.withCustomerStatus(await this.store.listByUser(input.userId, { limit }));
    });
  }

  private async withCustomerStatus(tickets: SupportTicket[]): Promise<SupportTicket[]> {
    const open = tickets.filter((t) => !isFinished(t.status)).map((t) => t.id);
    const waiting = new Set((await this.lifecycle.awaitingCustomer(open)).map((row) => row.ticketId));
    return tickets.map((ticket) => ({
      ...ticket,
      customerStatus: isFinished(ticket.status) ? 'solved' : waiting.has(ticket.id) ? 'awaiting_reply' : 'open',
    }));
  }

  async listAllTickets(options: { limit?: number; filter?: unknown; sort?: unknown; q?: string } = {}): Promise<SupportTicket[]> {
    return withSupportSpan('support.listAllTickets', { op: 'listAllTickets' }, async () => {
      const limit = assertListAllTicketsLimit(options.limit);
      if (!this.deskQueryAsked(options)) return this.store.listAll({ limit });
      const facts = orderFacts(await this.narrow(await this.deskFacts(undefined), options), this.deskSort(options.sort), {
        now: this.now(),
        recovery: await this.recoveryLinks(),
      });
      return facts.slice(0, limit).map((fact) => fact.ticket);
    });
  }

  async getTicket(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportTicket> {
    return withSupportSpan('support.getTicket', { op: 'getTicket', ticketId: input.ticketId }, async () => {
      const ticket = await this.store.findById(input.ticketId);
      const visible = ticket !== null && (input.asOperator === true || ticket.userId === input.userId);
      if (!visible) throw ticketNotFound();
      if (input.asOperator === true && ticket.userId !== input.userId) await this.assertDeskVisible(input.userId, ticket.id);
      const merge = ticket.status === 'closed' ? await this.store.findMergeBySource(ticket.id) : null;
      const read = merge ? { ...ticket, mergedInto: merge.survivorId } : ticket;
      return ticket.userId === input.userId ? (await this.withCustomerStatus([read]))[0]! : read;
    });
  }

  async comment(input: {
    userId: string;
    ticketId: string;
    body: string;
    asOperator?: boolean;
    clientRequestId?: string;
    expectedSequence?: number;
  }): Promise<SupportComment> {
    return withSupportSpan('support.comment', { op: 'comment', ticketId: input.ticketId }, async () => {
      if (input.clientRequestId !== undefined) this.requireClientRequestId(input.clientRequestId);
      refuseCommentSecret(input.body);
      await this.getTicket({
        userId: input.userId,
        ticketId: input.ticketId,
        asOperator: input.asOperator,
      });
      if (input.asOperator && supportMacroUnfilled(input.body).length > 0) {
        throw new SupportError('the reply still holds a placeholder to fill', 'support.macro_placeholder_blank');
      }
      const result = await this.store.addComment({
        ticketId: input.ticketId,
        authorId: input.userId,
        authorRole: input.asOperator ? 'operator' : 'user',
        body: input.body,
        ...(input.clientRequestId !== undefined ? { clientRequestId: input.clientRequestId.trim() } : {}),
        ...(!input.asOperator ? { userCap: this.commentCap } : {}),
        ...(input.expectedSequence !== undefined ? { expectedSequence: input.expectedSequence } : {}),
      });
      if (result.status === 'refuse') {
        if (result.reason === 'not_found') throw ticketNotFound();
        if (result.reason === 'stale') throw staleTicket(result.newer);
        if (result.reason === 'cap_unset') {
          throw new SupportError('the comment cap per request is not set', 'support.comment_cap_unset', SUPPORT_COMMENT_CAP_KEY);
        }
        if (result.reason === 'cap_reached') {
          throw new SupportError('this request holds as many of your comments as it may', 'support.comment_cap_reached');
        }
        if (result.reason === 'idempotency_conflict') {
          throw new SupportError('idempotency key was already used for a different command', 'support.idempotency_conflict');
        }
        throw new SupportError('comment refused: ticket is terminal', 'support.comment.terminal');
      }
      if (result.replay) {
        if (result.ticket.updatedAt !== result.comment.createdAt) return result.comment;
        const settled = await this.lifecycle.get(input.ticketId);
        if (settled?.waitingSince && settled.waitingSince >= result.comment.createdAt) return result.comment;
      }
      const at = result.comment.createdAt;
      if (input.asOperator) {
        await this.lifecycle.setWaiting(input.ticketId, 'customer', at);
        await this.lifecycle.markFirstPublicReply(input.ticketId, at);
      } else {
        await this.lifecycle.setWaiting(input.ticketId, 'team', at);
      }
      return result.comment;
    });
  }

  async listComments(input: { userId: string; ticketId: string; asOperator?: boolean; limit?: number }): Promise<SupportComment[]> {
    return withSupportSpan('support.listComments', { op: 'listComments', ticketId: input.ticketId }, async () => {
      const limit = assertListCommentsLimit(input.limit);
      const ticket = await this.getTicket({
        userId: input.userId,
        ticketId: input.ticketId,
        asOperator: input.asOperator,
      });
      if (input.asOperator === true && ticket.userId !== input.userId) {
        return this.store.listComments(input.ticketId, { limit, withInternal: true });
      }
      return this.store.listComments(input.ticketId, { limit });
    });
  }

  async setStatus(input: {
    operatorId: string;
    ticketId: string;
    status: SupportTicketStatus;
    note?: string;
    expectedSequence?: number;
  }): Promise<SupportTicket> {
    return withSupportSpan('support.setStatus', { op: 'setStatus', ticketId: input.ticketId }, async (span) => {
      await this.assertDeskVisible(input.operatorId, input.ticketId);
      if (input.note) refuseCommentSecret(input.note);
      if (input.status === 'on_hold' && !input.note?.trim()) {
        throw new SupportError('say why the request is on hold', 'support.hold_reason_required');
      }
      const result = await this.store.setStatus({
        ticketId: input.ticketId,
        status: input.status,
        operatorId: input.operatorId,
        note: input.note ?? null,
        ...(input.expectedSequence !== undefined ? { expectedSequence: input.expectedSequence } : {}),
      });
      if (result.status === 'refuse') {
        if (result.reason === 'not_found') throw ticketNotFound();
        if (result.reason === 'stale') throw staleTicket(result.newer);
        if (result.reason === 'settle') throw new SupportError('support cannot settle', SUPPORT_SETTLE_REFUSE);
        throw new SupportError(
          `status change refused: ${result.reason}`,
          `support.transition_${result.reason === 'same_status' ? 'same_status' : 'illegal'}`,
        );
      }
      span.setAttribute('intafaced.support.ticket_id', result.ticket.id);
      span.setAttribute('intafaced.support.to_status', result.ticket.status);
      if (result.ticket.status === 'resolved' || result.ticket.status === 'closed') {
        await this.lifecycle.setWaiting(result.ticket.id, null, result.ticket.updatedAt);
      }
      if (result.ticket.status === 'resolved') {
        void this.ratingRequests
          .record({ ticketId: result.ticket.id, userId: result.ticket.userId, resolvedAt: result.ticket.updatedAt })
          .then(() => this.ratingRequests.flush())
          .catch(() => undefined);
      }
      return result.ticket;
    });
  }

  async attemptSettlement(input: { operatorId: string; act: SupportForbiddenSettlementAct; ticketId?: string }): Promise<never> {
    return withSupportSpan('support.attemptSettlement', { op: 'attemptSettlement', ticketId: input.ticketId }, async () => {
      void input.operatorId;
      const settle = checkSupportSettlement({ act: input.act });
      throw new SupportError('support cannot settle', settle.status === 'refuse' ? settle.code : SUPPORT_SETTLE_REFUSE);
    });
  }

  private responseTargetBook: ResponseTargetBook = new MemoryResponseTargetBook();
  useResponseTargets(book: ResponseTargetBook): void {
    this.responseTargetBook = book;
  }

  private async withResponseDue<T extends QueueEntry>(entries: readonly T[]): Promise<T[]> {
    const policy = await this.responseTargetBook.policy();
    if (!policy.active || entries.length === 0) return entries.map((entry) => ({ ...entry, responseDue: null }));
    const clocks = await this.responseTargetBook.clocks(entries.map((entry) => entry.ticketId));
    return entries.map((entry) => {
      const clock = clocks.get(entry.ticketId);
      return { ...entry, responseDue: clock ? { dueAt: clock.dueAt, targetMinutes: clock.targetMinutes } : null };
    });
  }

  private async queueWithResponseDue(result: QueueResult): Promise<QueueResult> {
    return result.status === 'empty' ? result : { status: 'ok', entries: await this.withResponseDue(result.entries) };
  }

  private recoveryLinks: () => Promise<ReadonlySet<string>> = async () => new Set();
  useRecoveryLinks(read: () => Promise<ReadonlySet<string>>): void {
    this.recoveryLinks = read;
  }

  async listOperatorQueue(
    options: { limit?: number; viewerId?: string; label?: string; filter?: unknown; sort?: unknown; q?: string } = {},
  ): Promise<QueueResult> {
    return withSupportSpan('support.listOperatorQueue', { op: 'listOperatorQueue' }, async () => {
      const limit = assertOperatorQueueLimit(options.limit);
      let tickets = await this.visibleTickets(options.viewerId, await this.store.listAll());
      if (options.label !== undefined) {
        if (!supportLabelSchema.safeParse(options.label).success) throw new SupportError('label is not valid', 'support.label_invalid');
        const carrying = await this.properties.ticketsWithLabel(options.label);
        tickets = tickets.filter((t) => carrying.has(t.id));
      }
      const recovery = await this.recoveryLinks();
      if (!this.deskQueryAsked(options))
        return this.queueWithResponseDue(buildOperatorQueue(tickets, { limit, now: this.now(), recovery }));
      const facts = await this.narrow(await this.deskFacts(options.viewerId), { ...options, label: undefined });
      const allowed = new Set(tickets.map((ticket) => ticket.id));
      const visible = facts.filter((fact) => allowed.has(fact.ticket.id));
      const sort = this.deskSort(options.sort);
      if (sort && !(sort.key === 'score' && sort.dir === 'desc')) {
        const ranked = rankOperatorQueue(
          visible.map((fact) => fact.ticket),
          this.now(),
          recovery,
        );
        const byId = new Map(visible.map((fact) => [fact.ticket.id, fact]));
        const ordered = orderFacts(
          ranked.map((entry) => byId.get(entry.ticketId)).filter((fact): fact is DeskFact => fact !== undefined),
          sort,
          { now: this.now(), recovery },
        );
        const page = ordered.slice(0, limit);
        if (page.length === 0) return { status: 'empty' };
        const entryById = new Map(ranked.map((entry) => [entry.ticketId, entry]));
        return this.queueWithResponseDue({ status: 'ok', entries: page.map((fact) => entryById.get(fact.ticket.id)!) });
      }
      return this.queueWithResponseDue(
        buildOperatorQueue(
          visible.map((fact) => fact.ticket),
          { limit, now: this.now(), recovery },
        ),
      );
    });
  }

  async deskIsRestricted(): Promise<boolean> {
    return (await this.groups.list()).length > 0;
  }

  async listAllTicketsInScope(options: {
    limit?: number;
    viewerId: string;
    filter?: unknown;
    sort?: unknown;
    q?: string;
  }): Promise<SupportTicket[]> {
    return withSupportSpan('support.listAllTicketsInScope', { op: 'listAllTicketsInScope' }, async () => {
      const limit = assertListAllTicketsLimit(options.limit);
      if (!this.deskQueryAsked(options)) return (await this.visibleTickets(options.viewerId, await this.store.listAll())).slice(0, limit);
      const facts = orderFacts(await this.narrow(await this.deskFacts(options.viewerId), options), this.deskSort(options.sort), {
        now: this.now(),
        recovery: await this.recoveryLinks(),
      });
      return facts.slice(0, limit).map((fact) => fact.ticket);
    });
  }

  private deskQueryAsked(options: { filter?: unknown; sort?: unknown; q?: string }): boolean {
    return options.filter !== undefined || (options.sort !== undefined && options.sort !== null) || Boolean(options.q?.trim());
  }

  private deskFilter(raw: unknown): DeskFilter {
    try {
      return parseDeskFilter(raw);
    } catch (err) {
      throw this.viewFailure(err);
    }
  }

  private deskSort(raw: unknown): SupportViewSort | null {
    try {
      return parseDeskSort(raw);
    } catch (err) {
      throw this.viewFailure(err);
    }
  }

  private viewFailure(err: unknown): Error {
    if (err instanceof ViewError) return new SupportError(err.code, err.code, err.missingKey);
    if (err instanceof SupportError) return err;
    return err instanceof Error ? err : new Error(String(err));
  }

  private async deskFacts(viewerId: string | undefined): Promise<DeskFact[]> {
    const tickets = await this.visibleTickets(viewerId, await this.store.listAll());
    const grouped = await this.groups.groupedTickets();
    const facts: DeskFact[] = [];
    for (const ticket of tickets) {
      const [props, life] = await Promise.all([this.properties.get(ticket.id), this.lifecycle.get(ticket.id)]);
      facts.push({
        ticket,
        priority: props.priority,
        ticketType: props.ticketType,
        labels: props.labels,
        groupId: grouped.get(ticket.id) ?? null,
        waitingOn: life.waitingOn,
      });
    }
    return facts;
  }

  private async narrow(facts: DeskFact[], options: { filter?: unknown; q?: string; label?: string }): Promise<DeskFact[]> {
    const filter = options.filter === undefined ? null : this.deskFilter(options.filter);
    const needle = options.q?.trim() ?? '';
    return facts.filter((fact) => (filter === null || filterMatches(filter, fact)) && (needle === '' || searchHits(fact.ticket, needle)));
  }

  async groupHistory(input: { actorId: string; groupId: string }): Promise<GroupLogEntry[]> {
    if (!(await this.staff.get(input.actorId))) throw new SupportError('only staff can read a group log', 'support.not_staff');
    if (!(await this.groups.get(input.groupId))) throw new SupportError('that group does not exist', 'support.group_unknown');
    const out: GroupLogEntry[] = [];
    for (const row of await this.groups.history(input.groupId)) {
      if ((row.action === 'ticket_grouped' || row.action === 'ticket_ungrouped') && row.subject !== null) {
        if (!(await this.deskSees(input.actorId, row.subject))) continue;
      }
      out.push(row);
    }
    return out;
  }

  async deskSees(viewerId: string, ticketId: string): Promise<boolean> {
    const hidden = new Error('hidden');
    try {
      await this.assertDeskVisible(viewerId, ticketId, () => hidden);
      return true;
    } catch (err) {
      if (err === hidden) return false;
      throw err;
    }
  }

  /** The first lead is named by a founder (`runsTheHouse`); from then on a lead names the rest. */
  async appointStaff(input: {
    actorId: string;
    runsTheHouse: boolean;
    userId: string;
    role: StaffRole;
    idempotencyKey: string;
  }): Promise<StaffMember> {
    return this.withIdempotency(`appoint:${input.idempotencyKey}`, `${input.actorId}:${input.userId}:${input.role}`, async () => {
      const existing = await this.staff.list();
      const actor = await this.staff.get(input.actorId);
      if (existing.length === 0) {
        if (!input.runsTheHouse) throw new SupportError('only a founder can name the first lead', 'support.not_lead');
        if (input.role !== 'lead') throw new SupportError('the first staff appointment must be a lead', 'support.staff_bootstrap');
      } else if (actor?.role !== 'lead') {
        throw new SupportError('only a lead can appoint staff', 'support.not_lead');
      }
      return this.staff.appoint({ userId: input.userId, role: input.role, by: input.actorId, at: new Date().toISOString() });
    });
  }

  async close(input: { userId: string; ticketId: string; clientRequestId: string }): Promise<SupportTicket> {
    return withSupportSpan('support.close', { op: 'close', ticketId: input.ticketId }, async () => {
      this.requireClientRequestId(input.clientRequestId);
      const result = await this.store.closeByOwner(input);
      if (result.status === 'refuse') {
        if (result.reason === 'not_found') throw ticketNotFound();
        if (result.reason === 'settle') throw new SupportError('support cannot settle', SUPPORT_SETTLE_REFUSE);
        throw new SupportError(
          `status change refused: ${result.reason}`,
          `support.transition_${result.reason === 'same_status' ? 'same_status' : 'illegal'}`,
        );
      }
      return result.ticket;
    });
  }

  async rate(input: {
    userId: string;
    ticketId: string;
    score: number;
    note?: string | null;
    clientRequestId: string;
  }): Promise<TicketRating> {
    return withSupportSpan('support.rate', { op: 'rate', ticketId: input.ticketId }, async () => {
      this.requireClientRequestId(input.clientRequestId);
      const result = await this.store.rateByOwner(input);
      if (result.status === 'refuse') {
        if (result.reason === 'not_found') throw ticketNotFound();
        if (result.reason === 'already_rated') throw new SupportError('ticket already rated', 'support.already_rated');
        if (result.reason === 'score') throw new SupportError('rating score out of range', 'support.rate_score_out_of_range');
        if (result.reason === 'note') throw new SupportError('rating note too long', 'support.rate_note_too_long');
        throw new SupportError('rating refused for this status', 'support.rate_status_refused');
      }
      return result.rating;
    });
  }

  async rating(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<TicketRating | null> {
    return withSupportSpan('support.rating', { op: 'rating', ticketId: input.ticketId }, async () => {
      if (input.asOperator === true) await this.assertDeskVisible(input.userId, input.ticketId);
      const result = await this.store.readRating({
        userId: input.userId,
        ticketId: input.ticketId,
        asOperator: input.asOperator === true,
      });
      if (result.status === 'refuse') throw ticketNotFound();
      return result.rating;
    });
  }

  private requireClientRequestId(clientRequestId: string): void {
    const key = clientRequestId?.trim() ?? '';
    if (!key || key.length > 200) {
      throw new SupportError('client request id is required', 'support.client_request_id_required');
    }
  }
}

export function requireSupportOps(principal: Principal): void {
  try {
    requireScope(principal, 'support:ops');
  } catch {
    throw new AuthError('support:ops required for operator actions', 'scope.denied');
  }
}
