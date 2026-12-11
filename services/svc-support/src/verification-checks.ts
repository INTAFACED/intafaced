import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import type {
  SupportDisclosureKind,
  SupportRecordVerificationCheckInput,
  SupportTicket,
  SupportVerificationCheck,
  SupportVerificationCheckKind,
  SupportVerificationChecks,
  SupportVerificationErrorCode,
} from '@intafaced/contracts';
import {
  matchedVerificationCount,
  SUPPORT_VERIFICATION_CHECK_OWNER,
  SUPPORT_VERIFICATION_CHECKS_REQUIRED,
  supportVerificationCheckSchema,
} from '@intafaced/contracts/support-verification-checks';
import { SupportError } from './support-service.js';

export interface VerificationAnswer {
  matches(input: { kind: SupportVerificationCheckKind; value: string; userId: string }): Promise<boolean | null>;
}

export type VerificationOwners = Partial<Record<'svc-identity' | 'svc-trade' | 'svc-pay', VerificationAnswer>>;

export type StoredCheck = SupportVerificationCheck & { valueDigest: string };

export type VerificationAuditRow = {
  ticketId: string;
  action: 'record' | 'disclosure';
  kind: SupportVerificationCheckKind | SupportDisclosureKind;
  outcome: string;
  operator: string;
  at: string;
};

export interface CheckBook {
  list(ticketId: string): Promise<SupportVerificationCheck[]>;
  find(ticketId: string, kind: SupportVerificationCheckKind, valueDigest: string): Promise<SupportVerificationCheck | null>;
  put(check: StoredCheck, cap: number): Promise<SupportVerificationCheck | null>;
  attemptsUsed(ticketId: string): Promise<number>;
  audit(row: VerificationAuditRow): Promise<void>;
}

function normalizeCheckValue(kind: SupportVerificationCheckKind, value: string): string {
  const v = value.trim();
  return kind === 'client_order_id' ? v : v.toLowerCase();
}

export function checkDigest(ticketId: string, kind: SupportVerificationCheckKind, value: string): string {
  return createHash('sha256')
    .update(`verify:${ticketId.toLowerCase()}:${kind}:${normalizeCheckValue(kind, value)}`)
    .digest('hex');
}

const publicCheck = ({ valueDigest: _digest, ...check }: StoredCheck): SupportVerificationCheck => check;

export class MemoryCheckBook implements CheckBook {
  readonly rows: StoredCheck[] = [];
  readonly trail: VerificationAuditRow[] = [];

  async list(ticketId: string): Promise<SupportVerificationCheck[]> {
    return this.rows.filter((row) => row.ticketId === ticketId).map(publicCheck);
  }

  async find(ticketId: string, kind: SupportVerificationCheckKind, valueDigest: string): Promise<SupportVerificationCheck | null> {
    const row = this.rows.find((r) => r.ticketId === ticketId && r.kind === kind && r.valueDigest === valueDigest);
    return row ? publicCheck(row) : null;
  }

  async put(check: StoredCheck, cap: number): Promise<SupportVerificationCheck | null> {
    const existing = await this.find(check.ticketId, check.kind, check.valueDigest);
    if (existing) return existing;
    if ((await this.attemptsUsed(check.ticketId)) >= cap) return null;
    this.rows.push({ ...check });
    return publicCheck(check);
  }

  async attemptsUsed(ticketId: string): Promise<number> {
    return this.rows.filter((row) => row.ticketId === ticketId).length;
  }

  async audit(row: VerificationAuditRow): Promise<void> {
    this.trail.push({ ...row });
  }
}

type PgCheck = {
  ticket_id: string;
  kind: SupportVerificationCheckKind;
  matched: boolean;
  checked_by: string;
  checked_at: Date;
};

function fromRow(row: PgCheck): SupportVerificationCheck {
  return supportVerificationCheckSchema.parse({
    ticketId: row.ticket_id,
    kind: row.kind,
    matched: row.matched,
    checkedBy: row.checked_by,
    checkedAt: row.checked_at.toISOString(),
  });
}

export class SqlCheckBook implements CheckBook {
  constructor(private readonly sql: Sql) {}

  async list(ticketId: string): Promise<SupportVerificationCheck[]> {
    const rows = await this.sql<PgCheck[]>`
      SELECT ticket_id, kind, matched, checked_by, checked_at FROM support.ticket_verification_checks
      WHERE ticket_id = ${ticketId} ORDER BY checked_at, kind, value_digest
    `;
    return rows.map(fromRow);
  }

  async find(ticketId: string, kind: SupportVerificationCheckKind, valueDigest: string): Promise<SupportVerificationCheck | null> {
    const rows = await this.sql<PgCheck[]>`
      SELECT ticket_id, kind, matched, checked_by, checked_at FROM support.ticket_verification_checks
      WHERE ticket_id = ${ticketId} AND kind = ${kind} AND value_digest = ${valueDigest}
    `;
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async put(check: StoredCheck, cap: number): Promise<SupportVerificationCheck | null> {
    const written = await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`support.verification_checks:${check.ticketId}`}, 0))`;
      const [same] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM support.ticket_verification_checks
        WHERE ticket_id = ${check.ticketId} AND kind = ${check.kind} AND value_digest = ${check.valueDigest}
      `;
      if ((same?.n ?? 0) > 0) return true;
      const [used] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM support.ticket_verification_checks WHERE ticket_id = ${check.ticketId}
      `;
      if ((used?.n ?? 0) >= cap) return false;
      await tx`
        INSERT INTO support.ticket_verification_checks (ticket_id, kind, value_digest, matched, checked_by, checked_at)
        VALUES (${check.ticketId}, ${check.kind}, ${check.valueDigest}, ${check.matched}, ${check.checkedBy}, ${check.checkedAt})
      `;
      return true;
    });
    if (!written) return null;
    const found = await this.find(check.ticketId, check.kind, check.valueDigest);
    if (!found) throw new Error('support.ticket_verification_checks: the check was neither written nor found');
    return found;
  }

  async attemptsUsed(ticketId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM support.ticket_verification_checks WHERE ticket_id = ${ticketId}
    `;
    return row?.n ?? 0;
  }

  async audit(row: VerificationAuditRow): Promise<void> {
    await this.sql`
      INSERT INTO support.verification_audit (ticket_id, action, kind, outcome, operator, at)
      VALUES (${row.ticketId}, ${row.action}, ${row.kind}, ${row.outcome}, ${row.operator}, ${row.at})
    `;
  }
}

function refuse(code: SupportVerificationErrorCode | 'support.ticket_closed', message: string, detail?: string): SupportError {
  return new SupportError(message, code, detail);
}

type TicketReader = {
  getTicket(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportTicket>;
};

export class VerificationChecks {
  constructor(
    private readonly book: CheckBook,
    private readonly support: TicketReader,
    private readonly attemptsAllowed: number | null,
    private readonly owners: VerificationOwners = {},
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async openTicket(
    operatorId: string,
    ticketId: string,
    action: VerificationAuditRow['action'],
    kind: VerificationAuditRow['kind'],
    closed: string,
  ): Promise<SupportTicket> {
    const ticket = await this.support.getTicket({ userId: operatorId, ticketId, asOperator: true });
    if (ticket.status === 'closed') {
      await this.book.audit({
        ticketId: ticket.id,
        action,
        kind,
        outcome: 'support.ticket_closed',
        operator: operatorId,
        at: this.now().toISOString(),
      });
      throw refuse('support.ticket_closed', closed);
    }
    return ticket;
  }

  async record(operatorId: string, input: SupportRecordVerificationCheckInput): Promise<SupportVerificationCheck> {
    const ticket = await this.openTicket(operatorId, input.ticketId, 'record', input.kind, 'a closed request takes no further checks');
    const at = this.now().toISOString();
    const trail = (outcome: string) =>
      this.book.audit({ ticketId: ticket.id, action: 'record', kind: input.kind, outcome, operator: operatorId, at });
    const fail = async (code: SupportVerificationErrorCode, message: string, detail?: string): Promise<never> => {
      await trail(code);
      throw refuse(code, message, detail);
    };

    const cap = this.attemptsAllowed;
    if (cap === null) return fail('support.verification_attempts_unset', 'the owner has not set how many checks a request may take');

    const valueDigest = checkDigest(ticket.id, input.kind, input.value);
    const existing = await this.book.find(ticket.id, input.kind, valueDigest);
    if (existing) {
      if (existing.matched) {
        await trail('already_recorded');
        return existing;
      }
      return fail('support.verification_mismatch', 'the check does not match');
    }
    const exhausted = () => fail('support.verification_attempts_exhausted', 'this request has taken every check attempt allowed', `${cap}`);
    if ((await this.book.attemptsUsed(ticket.id)) >= cap) return exhausted();

    const ownerName = SUPPORT_VERIFICATION_CHECK_OWNER[input.kind];
    const owner = this.owners[ownerName];
    if (!owner) return fail('support.disclosure_unwired', `${ownerName} serves the desk no door for this check yet`, ownerName);
    let matched: boolean | null;
    try {
      matched = await owner.matches({ kind: input.kind, value: normalizeCheckValue(input.kind, input.value), userId: ticket.userId });
    } catch {
      matched = null;
    }
    if (matched === null) return fail('support.disclosure_unwired', `${ownerName} gave no verified answer`, ownerName);

    const check = await this.book.put(
      { ticketId: ticket.id, kind: input.kind, valueDigest, matched, checkedBy: operatorId, checkedAt: at },
      cap,
    );
    if (!check) return exhausted();
    if (!check.matched) return fail('support.verification_mismatch', 'the check does not match');
    await trail('matched');
    return check;
  }

  async list(operatorId: string, ticketId: string): Promise<SupportVerificationChecks> {
    const ticket = await this.support.getTicket({ userId: operatorId, ticketId, asOperator: true });
    const checks = await this.book.list(ticket.id);
    return {
      required: SUPPORT_VERIFICATION_CHECKS_REQUIRED,
      matched: matchedVerificationCount(checks),
      attemptsAllowed: this.attemptsAllowed,
      attemptsUsed: await this.book.attemptsUsed(ticket.id),
      checks,
    };
  }
}
