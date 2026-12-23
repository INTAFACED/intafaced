import type { Sql } from 'postgres';
import { SUPPORT_TICKET_LINK_KINDS } from '@intafaced/contracts/support-desk-procedures';
import type { SupportTicket, SupportWithdrawalDestination } from '@intafaced/contracts';
import type { SupportMyLinkedRecord } from '@intafaced/contracts/support-customer-procedures';
import type { SupportLinkedRecord, SupportLinkedRecordInput, SupportVenueLink } from '@intafaced/contracts/support-read-grants';
import { SUPPORT_READ_DESTINATIONS_MAX, supportWithdrawalIdSchema } from '@intafaced/contracts/support-read-grants';
import { SupportError } from './support-service.js';

export type TicketLinkKind = (typeof SUPPORT_TICKET_LINK_KINDS)[number];

const LINK_RECORD_NOT_OWNED = 'support.link_record_not_owned' as const;
const LINK_RECORD_UNVERIFIABLE = 'support.link_record_unverifiable' as const;

export interface TicketLink {
  readonly ticketId: string;
  readonly kind: TicketLinkKind;
  readonly recordId: string;
  readonly recoveryRequired: boolean;
  readonly linkedBy: string;
  readonly linkedAt: string;
}

export type VenueWithdrawalOwner = (input: { userId: string; withdrawalIds: string[] }) => Promise<SupportWithdrawalDestination[] | null>;

export type VenueLinkOwner = (input: {
  userId: string;
  kind: 'order' | 'deposit';
  recordIds: string[];
}) => Promise<SupportVenueLink[] | null>;

export type LinkedRecordOwner = (input: { userId: string; records: SupportLinkedRecordInput[] }) => Promise<SupportLinkedRecord[] | null>;

export interface LinkBook {
  list(ticketId: string): Promise<TicketLink[]>;
  put(link: TicketLink): Promise<TicketLink>;
  openOrderLinks(): Promise<OpenOrderLink[]>;
}

export type OpenOrderLink = Pick<TicketLink, 'ticketId' | 'recordId' | 'recoveryRequired'> & { readonly userId: string };

type TicketReader = {
  getTicket(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportTicket>;
};

const RECOVERY_LIVE_READS_MAX = 50;

const noAnswer = async () => null;

export class TicketLinks {
  constructor(
    private readonly book: LinkBook,
    private readonly support: TicketReader,
    private readonly venueWithdrawals: VenueWithdrawalOwner = noAnswer,
    private readonly venueLinks: VenueLinkOwner = noAnswer,
    private readonly linkedRecords: LinkedRecordOwner = noAnswer,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async mine(userId: string, ticketId: string): Promise<SupportMyLinkedRecord[]> {
    const ticket = await this.support.getTicket({ userId, ticketId });
    const links = (await this.book.list(ticket.id)).slice(0, SUPPORT_READ_DESTINATIONS_MAX);
    if (links.length === 0) return [];
    const records = links.map(({ kind, recordId }) => ({ kind, recordId }));
    const read = await this.linkedRecords({ userId: ticket.userId, records }).catch(() => null);
    return links.map(({ kind, recordId, linkedAt }) => ({
      kind,
      recordId,
      linkedAt,
      facts: read?.find((row) => row.kind === kind && row.recordId === recordId)?.facts ?? null,
    }));
  }

  async list(operatorId: string, ticketId: string): Promise<TicketLink[]> {
    const ticket = await this.support.getTicket({ userId: operatorId, ticketId, asOperator: true });
    return this.book.list(ticket.id);
  }

  async link(operatorId: string, input: { ticketId: string; kind: TicketLinkKind; recordId: string }): Promise<TicketLink> {
    const ticket = await this.support.getTicket({ userId: operatorId, ticketId: input.ticketId, asOperator: true });
    if (ticket.status === 'closed') throw new SupportError('a closed request takes no links', 'support.ticket_closed');
    return input.kind === 'withdrawal'
      ? this.linkVenueWithdrawal({ operatorId, ticket, recordId: input.recordId })
      : this.linkVenueRecord({ operatorId, ticket, kind: input.kind, recordId: input.recordId });
  }

  private async linkVenueWithdrawal({
    operatorId,
    ticket,
    recordId,
  }: {
    operatorId: string;
    ticket: SupportTicket;
    recordId: string;
  }): Promise<TicketLink> {
    if (!supportWithdrawalIdSchema.safeParse(recordId).success) throw notOwned();
    const answered = await this.venueWithdrawals({ userId: ticket.userId, withdrawalIds: [recordId] }).catch(() => null);
    if (answered === null) throw unverifiable('svc-trade');
    if (!answered.some((w) => w.withdrawalId === recordId)) throw notOwned();
    return this.book.put({
      ticketId: ticket.id,
      kind: 'withdrawal',
      recordId,
      recoveryRequired: false,
      linkedBy: operatorId,
      linkedAt: this.now().toISOString(),
    });
  }

  private async linkVenueRecord({
    operatorId,
    ticket,
    kind,
    recordId,
  }: {
    operatorId: string;
    ticket: SupportTicket;
    kind: 'order' | 'deposit';
    recordId: string;
  }): Promise<TicketLink> {
    if (!supportWithdrawalIdSchema.safeParse(recordId).success) throw notOwned();
    const answered = await this.venueLinks({ userId: ticket.userId, kind, recordIds: [recordId] }).catch(() => null);
    if (answered === null) throw unverifiable('svc-trade');
    const mine = answered.find((r) => r.recordId === recordId);
    if (!mine) throw notOwned();
    return this.book.put({
      ticketId: ticket.id,
      kind,
      recordId,
      recoveryRequired: kind === 'order' && mine.unresolved,
      linkedBy: operatorId,
      linkedAt: this.now().toISOString(),
    });
  }

  async recoveryTickets(): Promise<Set<string>> {
    const links = await this.book.openOrderLinks();
    const live = links.slice(0, RECOVERY_LIVE_READS_MAX);
    const byUser = new Map<string, string[]>();
    for (const link of live) byUser.set(link.userId, [...new Set([...(byUser.get(link.userId) ?? []), link.recordId])]);
    const answers = new Map<string, Map<string, boolean> | null>();
    await Promise.all(
      [...byUser].map(async ([userId, recordIds]) => {
        const read = await this.venueLinks({ userId, kind: 'order', recordIds }).catch(() => null);
        answers.set(userId, read === null ? null : new Map(read.map((r) => [r.recordId, r.unresolved])));
      }),
    );
    const out = new Set<string>();
    links.forEach((link, i) => {
      const read = i < live.length ? (answers.get(link.userId) ?? null) : null;
      const unresolved = read === null ? link.recoveryRequired : (read.get(link.recordId) ?? false);
      if (unresolved) out.add(link.ticketId);
    });
    return out;
  }
}

function notOwned(): SupportError {
  return new SupportError("that record is not one of this request's customer's records", LINK_RECORD_NOT_OWNED);
}
function unverifiable(owner: string): SupportError {
  return new SupportError(`${owner} gave no answer, so nothing was linked`, LINK_RECORD_UNVERIFIABLE, owner);
}

interface LinkRow {
  ticket_id: string;
  kind: TicketLinkKind;
  record_id: string;
  recovery_required: boolean;
  linked_by: string;
  linked_at: Date;
}
const fromRow = (row: LinkRow): TicketLink => ({
  ticketId: row.ticket_id,
  kind: row.kind,
  recordId: row.record_id,
  recoveryRequired: row.recovery_required,
  linkedBy: row.linked_by,
  linkedAt: row.linked_at.toISOString(),
});

export class SqlLinkBook implements LinkBook {
  constructor(private readonly sql: Sql) {}

  async list(ticketId: string): Promise<TicketLink[]> {
    const rows = await this.sql<LinkRow[]>`
      SELECT ticket_id, kind, record_id, recovery_required, linked_by, linked_at FROM support.ticket_links
       WHERE ticket_id = ${ticketId} ORDER BY linked_at, kind, record_id
    `;
    return rows.map(fromRow);
  }

  async put(link: TicketLink): Promise<TicketLink> {
    await this.sql`
      INSERT INTO support.ticket_links (ticket_id, kind, record_id, recovery_required, linked_by, linked_at)
      VALUES (${link.ticketId}, ${link.kind}, ${link.recordId}, ${link.recoveryRequired}, ${link.linkedBy}, ${link.linkedAt})
      ON CONFLICT (ticket_id, kind, record_id) DO NOTHING
    `;
    const rows = await this.sql<LinkRow[]>`
      SELECT ticket_id, kind, record_id, recovery_required, linked_by, linked_at FROM support.ticket_links
       WHERE ticket_id = ${link.ticketId} AND kind = ${link.kind} AND record_id = ${link.recordId}
    `;
    return fromRow(rows[0]!);
  }

  async openOrderLinks(): Promise<OpenOrderLink[]> {
    const rows = await this.sql<{ ticket_id: string; record_id: string; recovery_required: boolean; user_id: string }[]>`
      SELECT l.ticket_id, l.record_id, l.recovery_required, t.user_id FROM support.ticket_links l
        JOIN support.tickets t ON t.id = l.ticket_id
       WHERE l.kind = 'order' AND t.status <> 'closed'
       ORDER BY l.recovery_required DESC, l.linked_at
    `;
    return rows.map((row) => ({
      ticketId: row.ticket_id,
      recordId: row.record_id,
      recoveryRequired: row.recovery_required,
      userId: row.user_id,
    }));
  }
}

export class MemoryLinkBook implements LinkBook {
  private readonly rows = new Map<string, TicketLink>();
  constructor(private readonly userOf: (ticketId: string) => string = () => '') {}
  async list(ticketId: string): Promise<TicketLink[]> {
    return [...this.rows.values()].filter((row) => row.ticketId === ticketId);
  }
  async put(link: TicketLink): Promise<TicketLink> {
    const key = `${link.ticketId}:${link.kind}:${link.recordId}`;
    const held = this.rows.get(key);
    if (held) return held;
    this.rows.set(key, link);
    return link;
  }
  async openOrderLinks(): Promise<OpenOrderLink[]> {
    return [...this.rows.values()].filter((row) => row.kind === 'order').map((row) => ({ ...row, userId: this.userOf(row.ticketId) }));
  }
}
