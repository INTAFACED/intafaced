import type { SupportTicketStatus } from '@intafaced/contracts';

const TICKET_TRANSITIONS: Readonly<Record<SupportTicketStatus, readonly SupportTicketStatus[]>> = {
  open: ['pending', 'on_hold', 'resolved', 'closed'],
  pending: ['open', 'on_hold', 'resolved', 'closed'],
  on_hold: ['open', 'pending', 'resolved', 'closed'],
  resolved: ['open', 'closed'],
  closed: [],
};

export type TransitionCheck = { readonly status: 'ok' } | { readonly status: 'refuse'; readonly reason: 'same_status' | 'illegal' };

export function checkTransition(from: SupportTicketStatus, to: SupportTicketStatus): TransitionCheck {
  if (from === to) return { status: 'refuse', reason: 'same_status' };
  const allowed = TICKET_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) return { status: 'refuse', reason: 'illegal' };
  return { status: 'ok' };
}

export function isTerminal(status: SupportTicketStatus): boolean {
  return (TICKET_TRANSITIONS[status] ?? []).length === 0;
}
