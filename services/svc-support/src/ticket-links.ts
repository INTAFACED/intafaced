import type { Sql } from 'postgres';
import { SUPPORT_TICKET_LINK_KINDS } from '@intafaced/contracts/support-desk-procedures';
import type { ServiceAuthMode, ServiceSigner, SupportTicket, SupportWithdrawalDestination } from '@intafaced/contracts';
import type { SupportVenueLink } from '@intafaced/contracts/support-read-grants';
import { supportWithdrawalIdSchema } from '@intafaced/contracts/support-read-grants';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { SUPPORT_RECORD_OWNERSHIP_PATH, supportRecordOwnershipResultSchema } from '@intafaced/contracts/support-record-ownership';
import { SupportError } from './support-service.js';
import type { TicketOrderSource } from './ticket-order.js';
import { identitySecretSet } from './identity-grounding-honesty.js';

/**
 * A REQUEST'S LINKS TO THE CUSTOMER'S OWN RECORDS (J-support-public-20 #1, SUP-0007).
 *
 * The desk links a request to a related order, withdrawal or deposit by the record's id. It is linked only when the
 * service that owns the record says it belongs to the ticket's customer: svc-trade for an order (its support order read,
 * comparing the owner here), svc-pay for a withdrawal or a deposit (its one-boolean ownership door). The customer comes off
 * the ticket, never from the operator's input. svc-support never reads those services' tables.
 *
 * Another customer's record and a record that doesn't exist refuse the same way, `support.link_record_not_owned`, so a link
 * attempt tells the desk nothing about an id that isn't the customer's. An owner that gives no answer (not wired, down)
 * refuses `support.link_record_unverifiable` and links nothing. Linking again is the same link.
 *
 * With the custody layer off, as launch runs, INTAFACED holds none of the customer's money and svc-pay keeps no
 * withdrawal of theirs: a withdrawal is one their own wallet signed on their venue account through our door, named by
 * its key, and svc-trade says whether it is theirs (`VenueWithdrawalOwner`). An order is one their own wallet signed
 * through our door and a deposit a credit the venue records into their own venue account, each named by its key, and
 * svc-trade says whether it is theirs and whether an order's outcome is unresolved (`VenueLinkOwner`): such an order ranks
 * the request as a recovery-required one does, read again from svc-trade as the queue ranks.
 *
 * A request linked to an order whose hold is unresolved (`recovery_required` or `hold_unknown` in svc-trade) ranks above a
 * withdrawal request of the same age in the desk's queue (`RECOVERY_LINK_WEIGHT`). The queue reads each open request's
 * linked orders from svc-trade as it ranks, so a hold resolved since the link stops ranking first and one that became
 * unresolved starts; the status read at link time stands in only when svc-trade gives no answer. Nothing here moves,
 * posts or reads money.
 */

export type TicketLinkKind = (typeof SUPPORT_TICKET_LINK_KINDS)[number];

export const LINK_RECORD_NOT_OWNED = 'support.link_record_not_owned' as const;
export const LINK_RECORD_UNVERIFIABLE = 'support.link_record_unverifiable' as const;

export interface TicketLink {
  readonly ticketId: string;
  readonly kind: TicketLinkKind;
  readonly recordId: string;
  /** svc-trade read the order's hold as unresolved when it was linked; false for a withdrawal or a deposit. */
  readonly recoveryRequired: boolean;
  readonly linkedBy: string;
  readonly linkedAt: string;
}

/** Whether svc-pay says a withdrawal or deposit is the customer's: true or false, or null when it gave no answer. */
export interface PayOwnership {
  owned(input: { kind: 'withdrawal' | 'deposit'; recordId: string; userId: string }): Promise<boolean | null>;
}

/**
 * svc-trade's venue withdrawals door (`SUPPORT_VENUE_WITHDRAWALS_READ`): of these keys, the customer's own signed venue
 * withdrawals; null when it gave no answer.
 */
export type VenueWithdrawalOwner = (input: { userId: string; withdrawalIds: string[] }) => Promise<SupportWithdrawalDestination[] | null>;

/**
 * svc-trade's venue links door (`SUPPORT_VENUE_LINKS_READ`): of these keys, the customer's own venue orders or deposits,
 * each with whether its outcome is unresolved; null when it gave no answer.
 */
export type VenueLinkOwner = (input: {
  userId: string;
  kind: 'order' | 'deposit';
  recordIds: string[];
}) => Promise<SupportVenueLink[] | null>;

/** Where links are kept. */
export interface LinkBook {
  list(ticketId: string): Promise<TicketLink[]>;
  /** Writes the link once per (ticket, kind, record); the same link again returns the first. */
  put(link: TicketLink): Promise<TicketLink>;
  /** The order links of requests that are not closed, each with its request's customer. */
  openOrderLinks(): Promise<OpenOrderLink[]>;
}

export type OpenOrderLink = Pick<TicketLink, 'ticketId' | 'recordId' | 'recoveryRequired'> & { readonly userId: string };

type TicketReader = {
  getTicket(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportTicket>;
};

/** Order statuses whose hold has an outcome nobody knows yet. */
export const UNRESOLVED_HOLD_STATUSES: ReadonlySet<string> = new Set(['recovery_required', 'hold_unknown']);

/** At most this many linked orders are read live per queue ranking; any beyond it rank by their link-time status. */
export const RECOVERY_LIVE_READS_MAX = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class TicketLinks {
  constructor(
    private readonly book: LinkBook,
    private readonly support: TicketReader,
    private readonly orders: TicketOrderSource | null,
    private readonly pay: PayOwnership | null,
    private readonly now: () => Date = () => new Date(),
    /** Set with the custody layer off: a withdrawal is a venue withdrawal, and svc-trade says whose it is. */
    private readonly venueWithdrawals: VenueWithdrawalOwner | null = null,
    /** Set with the custody layer off: an order or a deposit is the customer's own venue one, and svc-trade says whose. */
    private readonly venueLinks: VenueLinkOwner | null = null,
  ) {}

  async list(operatorId: string, ticketId: string): Promise<TicketLink[]> {
    const ticket = await this.support.getTicket({ userId: operatorId, ticketId, asOperator: true });
    return this.book.list(ticket.id);
  }

  async link(operatorId: string, input: { ticketId: string; kind: TicketLinkKind; recordId: string }): Promise<TicketLink> {
    const ticket = await this.support.getTicket({ userId: operatorId, ticketId: input.ticketId, asOperator: true });
    if (ticket.status === 'closed') throw new SupportError('a closed request takes no links', 'support.ticket_closed');
    if (input.kind === 'withdrawal' && this.venueWithdrawals)
      return this.linkVenueWithdrawal(this.venueWithdrawals, { operatorId, ticket, recordId: input.recordId });
    if (input.kind !== 'withdrawal' && this.venueLinks)
      return this.linkVenueRecord(this.venueLinks, { operatorId, ticket, kind: input.kind, recordId: input.recordId });
    if (!UUID.test(input.recordId)) throw notOwned();
    const recordId = input.recordId.toLowerCase();
    let recoveryRequired = false;
    if (input.kind === 'order') {
      if (!this.orders) throw unverifiable('svc-trade');
      const read = await this.orders.read(recordId);
      // An id svc-trade holds no order for refuses as another customer's order does; a trade that gave no answer links nothing.
      if (read.kind === 'missing') throw notOwned();
      if (read.kind === 'unknown') throw unverifiable('svc-trade');
      const owner = read.kind === 'order' ? read.order : read.owner;
      if (owner.orderId !== recordId || owner.userId !== ticket.userId) throw notOwned();
      recoveryRequired = UNRESOLVED_HOLD_STATUSES.has(owner.status);
    } else {
      if (!this.pay) throw unverifiable('svc-pay');
      const owned = await this.pay.owned({ kind: input.kind, recordId, userId: ticket.userId });
      if (owned === null) throw unverifiable('svc-pay');
      if (!owned) throw notOwned();
    }
    return this.book.put({
      ticketId: ticket.id,
      kind: input.kind,
      recordId,
      recoveryRequired,
      linkedBy: operatorId,
      linkedAt: this.now().toISOString(),
    });
  }

  /** A venue withdrawal, by its key as the customer's wallet signed it: linked when svc-trade answers it is theirs. */
  private async linkVenueWithdrawal(
    owner: VenueWithdrawalOwner,
    { operatorId, ticket, recordId }: { operatorId: string; ticket: SupportTicket; recordId: string },
  ): Promise<TicketLink> {
    if (!supportWithdrawalIdSchema.safeParse(recordId).success) throw notOwned();
    const answered = await owner({ userId: ticket.userId, withdrawalIds: [recordId] }).catch(() => null);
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

  /** A venue order or deposit, by its key: linked when svc-trade answers it is the customer's; an order marked unresolved. */
  private async linkVenueRecord(
    owner: VenueLinkOwner,
    { operatorId, ticket, kind, recordId }: { operatorId: string; ticket: SupportTicket; kind: 'order' | 'deposit'; recordId: string },
  ): Promise<TicketLink> {
    if (!supportWithdrawalIdSchema.safeParse(recordId).success) throw notOwned();
    const answered = await owner({ userId: ticket.userId, kind, recordIds: [recordId] }).catch(() => null);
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

  /** The open requests linked to an order whose hold is unresolved now, read from svc-trade as the queue ranks. */
  async recoveryTickets(): Promise<Set<string>> {
    const links = await this.book.openOrderLinks();
    if (this.venueLinks) return this.venueRecoveryTickets(this.venueLinks, links);
    const live = links.slice(0, RECOVERY_LIVE_READS_MAX);
    const statuses = this.orders
      ? await Promise.all(live.map((link) => this.orders!.read(link.recordId).catch(() => null)))
      : live.map(() => null);
    const out = new Set<string>();
    links.forEach((link, i) => {
      const read = statuses[i] ?? null;
      const status = read?.kind === 'order' ? read.order.status : read?.kind === 'fee_mixed' ? read.owner.status : null;
      if (status === null ? link.recoveryRequired : UNRESOLVED_HOLD_STATUSES.has(status)) out.add(link.ticketId);
    });
    return out;
  }

  /**
   * Custody off: each customer's linked venue orders read again from svc-trade in one call per customer. A customer whose
   * read gives no answer, and links beyond the live-read bound, rank by their link-time status.
   */
  private async venueRecoveryTickets(owner: VenueLinkOwner, links: readonly OpenOrderLink[]): Promise<Set<string>> {
    const live = links.slice(0, RECOVERY_LIVE_READS_MAX);
    const byUser = new Map<string, string[]>();
    for (const link of live) byUser.set(link.userId, [...new Set([...(byUser.get(link.userId) ?? []), link.recordId])]);
    const answers = new Map<string, Map<string, boolean> | null>();
    await Promise.all(
      [...byUser].map(async ([userId, recordIds]) => {
        const read = await owner({ userId, kind: 'order', recordIds }).catch(() => null);
        answers.set(userId, read === null ? null : new Map(read.map((r) => [r.recordId, r.unresolved])));
      }),
    );
    const out = new Set<string>();
    links.forEach((link, i) => {
      const read = i < live.length ? (answers.get(link.userId) ?? null) : null;
      // An order svc-trade no longer answers as theirs has no outcome left to wait for.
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
  /** Memory has no tickets table: whose each request is, when a caller says (unknown requests read as the empty user). */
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
  /** Memory has no tickets table, so every order link counts as open. */
  async openOrderLinks(): Promise<OpenOrderLink[]> {
    return [...this.rows.values()].filter((row) => row.kind === 'order').map((row) => ({ ...row, userId: this.userOf(row.ticketId) }));
  }
}

/**
 * svc-pay's ownership door (`packages/contracts/src/support-record-ownership.ts`), signed as svc-support. Any answer but a
 * verified `{ owned }` is no answer (null), never a guess.
 */
export function createPayOwnershipClient(
  baseUrl: string,
  internalSecret: string,
  s2s?: { signer: ServiceSigner; mode: ServiceAuthMode },
): PayOwnership | null {
  if (!baseUrl || !identitySecretSet(internalSecret)) return null;
  const target = new URL(`${baseUrl.replace(/\/$/, '')}${SUPPORT_RECORD_OWNERSHIP_PATH}`);
  const sign = serviceCallSigner({ service: 'svc-support', audience: 'svc-pay', legacySecret: internalSecret, s2s });
  return {
    async owned(input) {
      const body = JSON.stringify(input);
      try {
        const res = await fetch(target, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            ...sign(body, { method: 'POST', url: target, contentType: 'application/json' }),
          },
          body,
          signal: AbortSignal.timeout(5_000),
        });
        if (!res.ok) return null;
        const parsed = supportRecordOwnershipResultSchema.safeParse(await res.json());
        return parsed.success ? parsed.data.owned : null;
      } catch {
        return null;
      }
    },
  };
}
