import type { Sql } from 'postgres';
import type { SupportTicket, SupportTicketPriority, SupportTicketType, SupportViewSort, SupportWaitingOn } from '@intafaced/contracts';
import { supportTicketCategorySchema } from '@intafaced/contracts/support';
import { ticketQueueScore } from './operator-queue.js';

const FILTER_INVALID = 'support.filter_invalid' as const;
const SORT_INVALID = 'support.sort_invalid' as const;

const MAX_FILTER_NODES = 32;

const SORT_KEYS = ['created', 'updated', 'subject', 'status', 'priority', 'score'] as const;
const STATUSES = new Set(['open', 'pending', 'on_hold', 'resolved', 'closed']);
const PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);
const TYPES = new Set(['question', 'problem', 'incident']);
const WAITING = new Set(['team', 'customer']);
const CATEGORIES = new Set<string>(supportTicketCategorySchema.options);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LABEL_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const PRIORITY_RANK: Record<string, number> = { low: 0, normal: 1, high: 2, urgent: 3 };
const STATUS_RANK: Record<string, number> = { open: 0, pending: 1, on_hold: 2, resolved: 3, closed: 4 };

export class ViewError extends Error {
  constructor(
    readonly code: string,
    readonly missingKey?: string,
  ) {
    super(code);
    this.name = 'ViewError';
  }
}

export interface DeskFact {
  readonly ticket: SupportTicket;
  readonly priority: SupportTicketPriority | null;
  readonly ticketType: SupportTicketType | null;
  readonly labels: readonly string[];
  readonly groupId: string | null;
  readonly waitingOn: SupportWaitingOn | null;
}

export type DeskFilter =
  | { readonly all: DeskFilter[] }
  | { readonly any: DeskFilter[] }
  | { readonly field: string; readonly op: string; readonly value: string | null };

export function parseDeskFilter(raw: unknown): DeskFilter {
  return parseNode(raw, { n: 0 });
}

export function parseDeskSort(raw: unknown): SupportViewSort | null {
  if (raw === undefined || raw === null) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ViewError(SORT_INVALID);
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).sort().join(',') !== 'dir,key') throw new ViewError(SORT_INVALID);
  if (typeof o.key !== 'string' || !(SORT_KEYS as readonly string[]).includes(o.key)) throw new ViewError(SORT_INVALID);
  if (o.dir !== 'asc' && o.dir !== 'desc') throw new ViewError(SORT_INVALID);
  return { key: o.key as SupportViewSort['key'], dir: o.dir };
}

export function filterMatches(filter: DeskFilter, fact: DeskFact): boolean {
  if ('all' in filter) return filter.all.every((child) => filterMatches(child, fact));
  if ('any' in filter) return filter.any.some((child) => filterMatches(child, fact));
  return clauseMatches(filter, fact);
}

export function searchHits(ticket: SupportTicket, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (needle === '') return true;
  return (
    ticket.subject.toLowerCase().includes(needle) ||
    ticket.body.toLowerCase().includes(needle) ||
    ticket.userId.toLowerCase().includes(needle)
  );
}

export type ScoreAt = { readonly now: Date; readonly recovery: ReadonlySet<string> };

export function orderFacts(facts: readonly DeskFact[], sort: SupportViewSort | null, at: ScoreAt): DeskFact[] {
  return [...facts].sort((a, b) => {
    const primary = sort ? compareOne(a, b, sort, at) : b.ticket.createdAt.localeCompare(a.ticket.createdAt);
    if (primary !== 0) return primary;
    const created = a.ticket.createdAt.localeCompare(b.ticket.createdAt);
    if (created !== 0) return created;
    return a.ticket.id.localeCompare(b.ticket.id);
  });
}

function parseNode(raw: unknown, budget: { n: number }): DeskFilter {
  budget.n += 1;
  if (budget.n > MAX_FILTER_NODES) throw new ViewError(FILTER_INVALID);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ViewError(FILTER_INVALID);
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o).sort().join(',');
  if (keys === 'all' || keys === 'any') {
    const kids = o[keys === 'all' ? 'all' : 'any'];
    if (!Array.isArray(kids)) throw new ViewError(FILTER_INVALID);
    const children = kids.map((kid) => parseNode(kid, budget));
    return keys === 'all' ? { all: children } : { any: children };
  }
  if (keys !== 'field,op,value') throw new ViewError(FILTER_INVALID);
  return parseClause(o);
}

function parseClause(o: Record<string, unknown>): DeskFilter {
  const field = o.field;
  const op = o.op;
  const value = o.value;
  if (typeof field !== 'string' || typeof op !== 'string') throw new ViewError(FILTER_INVALID);
  if (value !== null && typeof value !== 'string') throw new ViewError(FILTER_INVALID);
  const text = value === null ? null : value;
  if (field === 'labels') {
    if (text === null || !LABEL_RE.test(text) || (op !== 'eq' && op !== 'neq')) throw new ViewError(FILTER_INVALID);
    return { field, op, value: text };
  }
  if (field === 'created' || field === 'updated') {
    if (text === null || !TIME_RE.test(text) || !Number.isFinite(Date.parse(text)) || (op !== 'before' && op !== 'after' && op !== 'eq')) {
      throw new ViewError(FILTER_INVALID);
    }
    return { field, op, value: text };
  }
  if (op !== 'eq' && op !== 'neq') throw new ViewError(FILTER_INVALID);
  if (field === 'status') return enumClause(field, op, text, STATUSES, false);
  if (field === 'category') return enumClause(field, op, text, CATEGORIES, false);
  if (field === 'priority') return enumClause(field, op, text, PRIORITIES, true);
  if (field === 'type') return enumClause(field, op, text, TYPES, true);
  if (field === 'waiting_on') return enumClause(field, op, text, WAITING, true);
  if (field === 'assignee' || field === 'group' || field === 'requester') {
    if (text === null) {
      if (field === 'requester') throw new ViewError(FILTER_INVALID);
      return { field, op, value: null };
    }
    if (!UUID_RE.test(text)) throw new ViewError(FILTER_INVALID);
    return { field, op, value: text.toLowerCase() };
  }
  throw new ViewError(FILTER_INVALID);
}

function enumClause(field: string, op: string, value: string | null, allowed: Set<string>, nullable: boolean): DeskFilter {
  if (value === null) {
    if (!nullable) throw new ViewError(FILTER_INVALID);
    return { field, op, value: null };
  }
  if (!allowed.has(value)) throw new ViewError(FILTER_INVALID);
  return { field, op, value };
}

function clauseMatches(clause: { field: string; op: string; value: string | null }, fact: DeskFact): boolean {
  if (clause.field === 'labels') {
    const has = fact.labels.includes(clause.value ?? '');
    return clause.op === 'eq' ? has : !has;
  }
  const actual = readField(fact, clause.field);
  if (clause.field === 'created' || clause.field === 'updated') {
    const left = Date.parse(actual ?? '');
    const right = Date.parse(clause.value ?? '');
    if (clause.op === 'before') return left < right;
    if (clause.op === 'after') return left > right;
    return left === right;
  }
  const same = norm(actual) === norm(clause.value);
  return clause.op === 'eq' ? same : !same;
}

function readField(fact: DeskFact, field: string): string | null {
  switch (field) {
    case 'status':
      return fact.ticket.status;
    case 'category':
      return fact.ticket.category;
    case 'priority':
      return fact.priority;
    case 'type':
      return fact.ticketType;
    case 'assignee':
      return fact.ticket.assigneeId;
    case 'group':
      return fact.groupId;
    case 'requester':
      return fact.ticket.userId;
    case 'waiting_on':
      return fact.waitingOn;
    case 'created':
      return fact.ticket.createdAt;
    case 'updated':
      return fact.ticket.updatedAt;
    default:
      return null;
  }
}

function norm(value: string | null): string | null {
  return value === null ? null : UUID_RE.test(value) ? value.toLowerCase() : value;
}

function compareOne(a: DeskFact, b: DeskFact, sort: SupportViewSort, at: ScoreAt): number {
  if (sort.key === 'score') {
    const delta = ticketQueueScore(a.ticket, at.now, at.recovery) - ticketQueueScore(b.ticket, at.now, at.recovery);
    return sort.dir === 'asc' ? delta : -delta;
  }
  if (sort.key === 'subject') {
    const delta = a.ticket.subject.localeCompare(b.ticket.subject);
    return sort.dir === 'asc' ? delta : -delta;
  }
  if (sort.key === 'created' || sort.key === 'updated') {
    const left = sort.key === 'created' ? a.ticket.createdAt : a.ticket.updatedAt;
    const right = sort.key === 'created' ? b.ticket.createdAt : b.ticket.updatedAt;
    const delta = left.localeCompare(right);
    return sort.dir === 'asc' ? delta : -delta;
  }
  const left =
    sort.key === 'status' ? (STATUS_RANK[a.ticket.status] ?? null) : a.priority === null ? null : (PRIORITY_RANK[a.priority] ?? null);
  const right =
    sort.key === 'status' ? (STATUS_RANK[b.ticket.status] ?? null) : b.priority === null ? null : (PRIORITY_RANK[b.priority] ?? null);
  return cmpRank(left, right, sort.dir);
}

function cmpRank(a: number | null, b: number | null, dir: 'asc' | 'desc'): number {
  if (a === null || b === null) {
    if (a === b) return 0;
    return a === null ? 1 : -1;
  }
  return dir === 'asc' ? a - b : b - a;
}
