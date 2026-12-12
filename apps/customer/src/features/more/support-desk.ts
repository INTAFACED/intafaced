import type { SupportTicketCategory } from '@intafaced/contracts/support-categories';

export const HIDDEN_FEATURE_ARTICLES: ReadonlySet<string> = new Set(['kb-paper-vs-live']);

export type TicketStatus = 'open' | 'pending' | 'on_hold' | 'resolved' | 'closed';
export type TicketCategory = SupportTicketCategory;

export interface TicketLike {
  id: string;
  subject: string;
  body: string;
  category: string;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
}

export const STATUS_FILTERS = ['all', 'active', 'resolved', 'closed'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

function matchesFilter(status: TicketStatus, filter: StatusFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'active') return status === 'open' || status === 'pending' || status === 'on_hold';
  return status === filter;
}

export function newestFirst<T extends { updatedAt: string }>(rows: readonly T[]): T[] {
  const time = (row: T) => {
    const at = Date.parse(row.updatedAt);
    return Number.isNaN(at) ? -Infinity : at;
  };
  return [...rows].sort((a, b) => time(b) - time(a));
}

export function filterTickets<T extends TicketLike>(rows: readonly T[], filter: StatusFilter, text: string): T[] {
  const needle = fold(text);
  return newestFirst(rows).filter((row) => {
    if (!matchesFilter(row.status, filter)) return false;
    if (!needle) return true;
    return fold(`${row.subject} ${row.body} ${ticketReference(row.id)}`).includes(needle);
  });
}

export function statusCounts(rows: readonly Pick<TicketLike, 'status'>[]): Record<StatusFilter, number> {
  const counts: Record<StatusFilter, number> = { all: rows.length, active: 0, resolved: 0, closed: 0 };
  for (const row of rows) {
    if (row.status === 'resolved') counts.resolved++;
    else if (row.status === 'closed') counts.closed++;
    else counts.active++;
  }
  return counts;
}

export function ticketReference(id: string): string {
  return `#${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

export function canFollowUp(status: TicketStatus): boolean {
  return status === 'closed';
}

export function followUpDraft(ticket: Pick<TicketLike, 'category' | 'subject'>, prefix: string): { category: string; subject: string } {
  return { category: ticket.category, subject: `${prefix} ${ticket.subject}`.slice(0, 200) };
}

export function canReply(status: TicketStatus): boolean {
  return status !== 'closed';
}

export function replyReopens(status: TicketStatus): boolean {
  return status === 'resolved';
}

export type ActionReason = 'closeAlreadyClosed' | 'rateNotYet' | 'rateDone' | 'attachClosed';
export type ActionState = { readonly available: true } | { readonly available: false; readonly reason: ActionReason };

export function requestActionStates(status: TicketStatus, rated: boolean): Record<'close' | 'rate' | 'attach', ActionState> {
  return {
    close: status === 'closed' ? { available: false, reason: 'closeAlreadyClosed' } : { available: true },
    rate:
      status !== 'resolved' && status !== 'closed'
        ? { available: false, reason: 'rateNotYet' }
        : rated
          ? { available: false, reason: 'rateDone' }
          : { available: true },
    attach: status === 'closed' ? { available: false, reason: 'attachClosed' } : { available: true },
  };
}
export type RequestActionId = 'close' | 'rate' | 'attach';

export const RATING_SCORES = [1, 2, 3, 4, 5] as const;
export const RATING_NOTE_MAX = 500;

export const KB_CATEGORIES = ['all', 'account', 'security', 'trading', 'money', 'general'] as const;
export type KbCategory = (typeof KB_CATEGORIES)[number];

const KB_GROUP_BY_ID: Readonly<Record<string, Exclude<KbCategory, 'all'>>> = {
  'kb-account-access': 'account',
  'kb-security-basics': 'security',
  'kb-orders-status': 'trading',
  'kb-paper-vs-live': 'trading',
  'kb-deposit-withdraw-honest': 'money',
};
const KB_GROUP_BY_WORD: readonly (readonly [RegExp, Exclude<KbCategory, 'all'>])[] = [
  [/security|passkey|2fa|totp|password|phish/, 'security'],
  [/account|login|sign|verify|kyc|profile/, 'account'],
  [/order|trade|market|paper|convert|buy|sell/, 'trading'],
  [/deposit|withdraw|bank|pay|fee|card|transfer|money/, 'money'],
];

function kbCategory(id: string): Exclude<KbCategory, 'all'> {
  const known = KB_GROUP_BY_ID[id];
  if (known) return known;
  const lower = id.toLowerCase();
  for (const [pattern, group] of KB_GROUP_BY_WORD) if (pattern.test(lower)) return group;
  return 'general';
}

export function kbCategoryCounts(ids: readonly string[]): Partial<Record<KbCategory, number>> {
  const counts: Partial<Record<KbCategory, number>> = { all: ids.length };
  for (const id of ids) {
    const group = kbCategory(id);
    counts[group] = (counts[group] ?? 0) + 1;
  }
  return counts;
}

export function inKbCategory(id: string, category: KbCategory): boolean {
  return category === 'all' || kbCategory(id) === category;
}

export function supportEmail(configured?: string | undefined): string | null {
  const value = (configured ?? '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null;
}

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function supportRequestHref(ticketId: string): string {
  return `/support/tickets/${encodeURIComponent(ticketId)}`;
}

export const SUPPORT_TICKETS_HREF = '/support/tickets';

export function supportNewHref(subject = ''): string {
  const draft = subject.trim().slice(0, SUBJECT_MAX);
  return draft ? `/support/new?${new URLSearchParams({ subject: draft })}` : '/support/new';
}

function requestFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get('request');
  return value !== null && REQUEST_ID.test(value) ? value.toLowerCase() : null;
}

const SUBJECT_MAX = 200;

export type SupportRoute =
  | { view: 'help' }
  | { view: 'new'; subject: string; follows?: string }
  | { view: 'requests' }
  | { view: 'request'; id: string }
  | { view: 'badRequest' }
  | { view: 'unknown' };

export const supportFollowUpHref = (ticketId: string) => `/support/new?follows=${encodeURIComponent(ticketId)}`;

export function supportRoute(pathname: string, search: string): SupportRoute {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/support/new') {
    const params = new URLSearchParams(search);
    const subject = (params.get('subject') ?? '').trim().slice(0, SUBJECT_MAX);
    const follows = params.get('follows') ?? '';
    return REQUEST_ID.test(follows) ? { view: 'new', subject, follows: follows.toLowerCase() } : { view: 'new', subject };
  }
  if (path === '/support/tickets') return { view: 'requests' };
  const one = /^\/support\/tickets\/([^/]+)$/.exec(path);
  if (one) {
    let id = '';
    try {
      id = decodeURIComponent(one[1]!);
    } catch {
      return { view: 'badRequest' };
    }
    return REQUEST_ID.test(id) ? { view: 'request', id: id.toLowerCase() } : { view: 'badRequest' };
  }
  if (path !== '/support') return { view: 'unknown' };
  const legacy = requestFromSearch(search);
  return legacy ? { view: 'request', id: legacy } : { view: 'help' };
}

export type CustomerStatus = 'awaiting_reply' | 'open' | 'solved';
export function customerStatus(row: { status: TicketStatus; customerStatus?: CustomerStatus | undefined }): CustomerStatus {
  if (row.status === 'resolved' || row.status === 'closed') return 'solved';
  return row.customerStatus ?? 'open';
}

export function supportMailto(address: string, subject: string, body: string): string {
  return `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase().trim();
}

export function showRatePrompt(status: TicketStatus, ratingRead: boolean, rated: boolean): boolean {
  return ratingRead && !rated && requestActionStates(status, rated).rate.available;
}
