import type { SupportComment, SupportTicket } from '@intafaced/contracts';
import type { Part } from '@/lib/part';

export type TicketStatus = 'open' | 'pending' | 'on_hold' | 'resolved' | 'closed';

export interface QueueEntry {
  readonly ticketId: string;
  readonly userId: string;
  readonly category: string;
  readonly status: TicketStatus;
  readonly subject: string;
  readonly score: number;
  readonly ageMs: number;
  readonly createdAt: string;
}

export interface QueueRead {
  readonly entries: readonly QueueEntry[];
  readonly limit: number;
}

export interface SupportQueueView {
  readonly asOf: string;
  readonly queue: Part<QueueRead>;
}

export interface TicketDetail {
  readonly ticket: SupportTicket;
  readonly comments: Part<readonly SupportComment[]>;
}

export interface SupportTicketView {
  readonly asOf: string;
  readonly detail: Part<TicketDetail>;
}
