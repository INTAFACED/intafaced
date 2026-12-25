import { isRecord } from '@intafaced/contracts/guards';
import type { QueueEntry, QueueRead, TicketStatus } from './types';

export const QUEUE_PAGE = 100;
export const DESK_COMMENTS_READ = 100;
export const REPLY_MAX = 10_000;
export const NOTE_MAX = 500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const STATUS_CHOICES: readonly TicketStatus[] = ['open', 'pending', 'on_hold', 'resolved', 'closed'];

const TRANSITIONS: Readonly<Record<TicketStatus, readonly TicketStatus[]>> = {
  open: ['pending', 'on_hold', 'resolved', 'closed'],
  pending: ['open', 'on_hold', 'resolved', 'closed'],
  on_hold: ['open', 'pending', 'resolved', 'closed'],
  resolved: ['open', 'closed'],
  closed: [],
};

export const isTicketId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

export function allowedNextStatuses(from: string): readonly TicketStatus[] {
  return STATUS_CHOICES.includes(from as TicketStatus) ? TRANSITIONS[from as TicketStatus] : [];
}

function readEntry(raw: unknown): QueueEntry | null {
  if (!isRecord(raw)) return null;
  const { ticketId, userId, category, status, subject, score, ageMs, createdAt, timingKind, sla } = raw;
  if (!isTicketId(ticketId) || !isTicketId(userId)) return null;
  if (typeof category !== 'string' || category === '' || typeof subject !== 'string' || subject === '') return null;
  if (typeof status !== 'string' || !(STATUS_CHOICES as readonly string[]).includes(status)) return null;
  if (typeof score !== 'number' || !Number.isFinite(score)) return null;
  if (typeof ageMs !== 'number' || !Number.isFinite(ageMs) || ageMs < 0) return null;
  if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) return null;
  if (timingKind !== 'score_not_promise' || sla !== false) return null;
  return { ticketId, userId, category, status: status as TicketStatus, subject, score, ageMs, createdAt };
}

export function readQueueResult(raw: unknown, limit: number): QueueRead | null {
  if (!isRecord(raw)) return null;
  if (raw.status === 'empty') return Object.keys(raw).length === 1 ? { entries: [], limit } : null;
  if (raw.status !== 'ok' || !Array.isArray(raw.entries)) return null;
  const entries: QueueEntry[] = [];
  for (const row of raw.entries) {
    const entry = readEntry(row);
    if (!entry) return null;
    entries.push(entry);
  }
  return { entries, limit };
}

export function formatAge(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

export type SupportActionRequest =
  | { readonly action: 'reply'; readonly ticketId: string; readonly body: string; readonly commentCount?: number }
  | { readonly action: 'status'; readonly ticketId: string; readonly status: TicketStatus; readonly note?: string };

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= max;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

export function readActionRequest(raw: Record<string, unknown>): SupportActionRequest | null {
  if (raw.action === 'reply') {
    if (!isTicketId(raw.ticketId) || !isText(raw.body, REPLY_MAX)) return null;
    if (raw.commentCount !== undefined && !isCount(raw.commentCount)) return null;
    return {
      action: 'reply',
      ticketId: raw.ticketId,
      body: raw.body.trim(),
      ...(raw.commentCount === undefined ? {} : { commentCount: raw.commentCount }),
    };
  }
  if (raw.action === 'status') {
    if (!isTicketId(raw.ticketId) || typeof raw.status !== 'string' || !(STATUS_CHOICES as readonly string[]).includes(raw.status))
      return null;
    if (raw.note !== undefined && !isText(raw.note, NOTE_MAX)) return null;
    return {
      action: 'status',
      ticketId: raw.ticketId,
      status: raw.status as TicketStatus,
      ...(raw.note === undefined ? {} : { note: raw.note.trim() }),
    };
  }
  return null;
}
