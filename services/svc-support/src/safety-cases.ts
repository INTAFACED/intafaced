import { createHash, randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import type {
  BankScamTransferPort,
  SupportBereavementInput,
  SupportMulePolicy,
  SupportScamReportInput,
  SupportComplaintInput,
  SupportSafetyAcknowledgement,
  SupportSafetyCaseKind,
  SupportTicket,
} from '@intafaced/contracts';
import {
  SUPPORT_BEREAVEMENT_DATE_INVALID,
  SUPPORT_SAFETY_KEY_REUSED,
  SUPPORT_SCAM_TRANSFER_NOT_YOURS,
  SUPPORT_SCAM_TRANSFER_UNCHECKED,
  supportSafetyAcknowledgementSchema,
} from '@intafaced/contracts/support-safety';
import { SupportError } from './support-service.js';

export type StoredSafetyCase = {
  id: string;
  userId: string;
  kind: SupportSafetyCaseKind;
  requestKey: string;
  ticketId: string;
  reference: string;
  fingerprint: string;
  responseLimitDays: number | null;
  responseDueAt: string | null;
  acknowledgedAt: string;
  caseNote: string | null;
};

export interface SafetyBook {
  find(userId: string, kind: SupportSafetyCaseKind, requestKey: string): Promise<StoredSafetyCase | null>;
  put(row: StoredSafetyCase): Promise<StoredSafetyCase>;
  listByUser(userId: string, limit: number): Promise<StoredSafetyCase[]>;
}

export class MemorySafetyBook implements SafetyBook {
  readonly rows: StoredSafetyCase[] = [];

  async find(userId: string, kind: SupportSafetyCaseKind, requestKey: string): Promise<StoredSafetyCase | null> {
    return this.rows.find((r) => r.userId === userId && r.kind === kind && r.requestKey === requestKey) ?? null;
  }

  async put(row: StoredSafetyCase): Promise<StoredSafetyCase> {
    const prior = await this.find(row.userId, row.kind, row.requestKey);
    if (prior) return prior;
    const sameTicket = this.rows.find((r) => r.ticketId === row.ticketId);
    if (sameTicket) return sameTicket;
    this.rows.push({ ...row });
    return row;
  }

  async listByUser(userId: string, limit: number): Promise<StoredSafetyCase[]> {
    return this.rows
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.acknowledgedAt.localeCompare(a.acknowledgedAt))
      .slice(0, limit);
  }
}

type PgSafetyCase = {
  id: string;
  user_id: string;
  kind: SupportSafetyCaseKind;
  request_key: string;
  ticket_id: string;
  reference: string;
  fingerprint: string;
  response_limit_days: number | null;
  response_due_at: Date | null;
  acknowledged_at: Date;
  case_note: string | null;
};

function fromRow(row: PgSafetyCase): StoredSafetyCase {
  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    requestKey: row.request_key,
    ticketId: row.ticket_id,
    reference: row.reference,
    fingerprint: row.fingerprint,
    responseLimitDays: row.response_limit_days,
    responseDueAt: row.response_due_at ? row.response_due_at.toISOString() : null,
    acknowledgedAt: row.acknowledged_at.toISOString(),
    caseNote: row.case_note ?? null,
  };
}

export class SqlSafetyBook implements SafetyBook {
  constructor(private readonly sql: Sql) {}

  async find(userId: string, kind: SupportSafetyCaseKind, requestKey: string): Promise<StoredSafetyCase | null> {
    const rows = await this.sql<PgSafetyCase[]>`
      SELECT * FROM support.safety_cases WHERE user_id = ${userId} AND kind = ${kind} AND request_key = ${requestKey}
    `;
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async put(row: StoredSafetyCase): Promise<StoredSafetyCase> {
    await this.sql`
      INSERT INTO support.safety_cases (id, user_id, kind, request_key, ticket_id, reference, fingerprint,
        response_limit_days, response_due_at, acknowledged_at, case_note)
      VALUES (${row.id}, ${row.userId}, ${row.kind}, ${row.requestKey}, ${row.ticketId}, ${row.reference}, ${row.fingerprint},
        ${row.responseLimitDays}, ${row.responseDueAt}, ${row.acknowledgedAt}, ${row.caseNote})
      ON CONFLICT DO NOTHING
    `;
    const rows = await this.sql<PgSafetyCase[]>`
      SELECT * FROM support.safety_cases
      WHERE (user_id = ${row.userId} AND kind = ${row.kind} AND request_key = ${row.requestKey}) OR ticket_id = ${row.ticketId}
      ORDER BY acknowledged_at LIMIT 1
    `;
    if (!rows[0]) throw new Error('support.safety_cases: the acknowledgement was neither written nor found');
    return fromRow(rows[0]);
  }

  async listByUser(userId: string, limit: number): Promise<StoredSafetyCase[]> {
    const rows = await this.sql<PgSafetyCase[]>`
      SELECT * FROM support.safety_cases WHERE user_id = ${userId} ORDER BY acknowledged_at DESC LIMIT ${limit}
    `;
    return rows.map(fromRow);
  }
}

export type SafetyDesk = {
  createTicket(input: {
    userId: string;
    category: SupportSafetyCaseKind;
    subject: string;
    body: string;
    clientRequestId: string;
  }): Promise<SupportTicket>;
};

const DAY_MS = 86_400_000;
const SAFETY_LIST_MAX = 50;

const REFERENCE_PREFIX: Record<SupportSafetyCaseKind, string> = { complaint: 'CP', bereavement: 'BR', scam: 'SC' };

function fingerprintOf(kind: SupportSafetyCaseKind, fields: Record<string, string | undefined>): string {
  const ordered = Object.keys(fields)
    .sort()
    .map((k) => [k, fields[k] ?? null]);
  return createHash('sha256')
    .update(JSON.stringify([kind, ordered]))
    .digest('hex');
}

export function referenceOf(kind: SupportSafetyCaseKind, ticketId: string): string {
  const digest = createHash('sha256').update(`safety-reference:${ticketId.toLowerCase()}`).digest('hex');
  return `${REFERENCE_PREFIX[kind]}-${digest.slice(0, 8).toUpperCase()}`;
}

function acknowledgementOf(row: StoredSafetyCase): SupportSafetyAcknowledgement {
  return supportSafetyAcknowledgementSchema.parse({
    id: row.id,
    kind: row.kind,
    ticketId: row.ticketId,
    reference: row.reference,
    acknowledgedAt: row.acknowledgedAt,
    responseDeadline:
      row.kind !== 'complaint'
        ? null
        : row.responseLimitDays !== null && row.responseDueAt !== null
          ? { status: 'set', dueAt: row.responseDueAt, limitDays: row.responseLimitDays }
          : { status: 'not_set' },
    caseNote: row.kind === 'scam' ? row.caseNote : null,
  });
}

const TOPIC_WORDS: Record<SupportComplaintInput['topic'], string> = {
  account: 'my account',
  cards: 'cards',
  payments: 'payments and transfers',
  trading: 'trading',
  support: 'the support I got',
  other: 'something else',
};

const SCAM_CONTACT_WORDS: Record<SupportScamReportInput['contactedBy'], string> = {
  phone_call: 'a phone call',
  text_message: 'a text message',
  email: 'email',
  social_media: 'social media',
  messaging_app: 'a messaging app',
  in_person: 'in person',
  other: 'another way',
};

export class SafetyCases {
  constructor(
    private readonly book: SafetyBook,
    private readonly desk: SafetyDesk,
    private readonly complaintResponseDays: number | null,
    private readonly now: () => Date = () => new Date(),
    private readonly transfers: BankScamTransferPort = { check: async () => ({ state: 'unavailable' }) },
    private readonly mulePolicyText: string | null = null,
  ) {}

  mulePolicy(): SupportMulePolicy {
    const text = this.mulePolicyText?.trim();
    return text ? { published: true, text } : { published: false };
  }

  async complain(userId: string, input: SupportComplaintInput): Promise<SupportSafetyAcknowledgement> {
    const outcome = input.outcome?.trim() || undefined;
    const fingerprint = fingerprintOf('complaint', { topic: input.topic, details: input.details, outcome });
    const subject = `Complaint about ${TOPIC_WORDS[input.topic]}`;
    const body = [
      `Complaint about ${TOPIC_WORDS[input.topic]}.`,
      '',
      input.details,
      ...(outcome ? ['', `What I want done: ${outcome}`] : []),
    ].join('\n');
    return this.acknowledge(userId, 'complaint', input.requestKey, fingerprint, subject, body);
  }

  async reportBereavement(userId: string, input: SupportBereavementInput): Promise<SupportSafetyAcknowledgement> {
    const day = Date.parse(`${input.dateOfDeath}T00:00:00Z`);
    if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== input.dateOfDeath || day > this.now().getTime()) {
      throw new SupportError('the date of death must be a real date that is not in the future', SUPPORT_BEREAVEMENT_DATE_INVALID);
    }
    const fields = {
      deceasedName: input.deceasedName,
      deceasedContact: input.deceasedContact?.trim() || undefined,
      dateOfDeath: input.dateOfDeath,
      relation: input.relation,
      reporterName: input.reporterName,
      reporterContact: input.reporterContact,
      details: input.details?.trim() || undefined,
    };
    const fingerprint = fingerprintOf('bereavement', fields);
    const body = [
      'A death is reported.',
      '',
      `Customer who died: ${fields.deceasedName}`,
      ...(fields.deceasedContact ? [`Email or handle they used: ${fields.deceasedContact}`] : []),
      `Date of death: ${fields.dateOfDeath}`,
      `Reported by: ${fields.reporterName} (${fields.relation.replace(/_/g, ' ')})`,
      `Reach the reporter at: ${fields.reporterContact}`,
      ...(fields.details ? ['', fields.details] : []),
    ].join('\n');
    return this.acknowledge(userId, 'bereavement', input.requestKey, fingerprint, 'Bereavement report', body);
  }

  async reportScam(userId: string, input: SupportScamReportInput): Promise<SupportSafetyAcknowledgement> {
    const details = input.details?.trim() || undefined;
    const fields = {
      when: input.when,
      amount: input.amount,
      assetId: input.assetId,
      transferId: input.transferId,
      contactedBy: input.contactedBy,
      details,
    };
    const fingerprint = fingerprintOf('scam', fields);
    const transferId = input.when === 'after_sending' ? input.transferId : undefined;
    const requestKey = transferId ? `scam-report:${transferId}` : `scam-report:before:${fingerprint.slice(0, 40)}`;
    const first = async () => {
      const prior = await this.book.find(userId, 'scam', requestKey);
      return prior ? acknowledgementOf(prior) : null;
    };
    const prior = await first();
    if (prior) return prior;
    if (transferId) {
      const answer = await this.transfers.check({ userId, transferId });
      if (answer.state === 'unavailable')
        throw new SupportError(
          'the bank could not say whether this transfer is yours, so the report was not taken',
          SUPPORT_SCAM_TRANSFER_UNCHECKED,
        );
      if (!answer.sent) throw new SupportError('this transfer is not one you sent', SUPPORT_SCAM_TRANSFER_NOT_YOURS);
    }
    const how = SCAM_CONTACT_WORDS[input.contactedBy];
    const body = [
      `A scam is reported, ${transferId ? 'after sending money' : 'before sending any money'}.`,
      '',
      `Amount: ${input.amount} ${input.assetId}`,
      ...(transferId ? [`Transfer: ${transferId}`] : []),
      `Contacted by: ${how}`,
      ...(details ? ['', details] : []),
    ].join('\n');
    const caseNote = [
      transferId
        ? `Scam report after sending money: ${input.amount} ${input.assetId} on transfer ${transferId}, which the bank confirms was sent from this account.`
        : `Scam report before sending any money: ${input.amount} ${input.assetId} asked for, and no transfer made.`,
      `Contacted by ${how}.`,
      transferId
        ? 'Next: the support team reviews the transfer and contacts you about asking for the money back.'
        : 'Next: the support team reviews the report and contacts you.',
    ].join(' ');
    try {
      return await this.acknowledge(userId, 'scam', requestKey, fingerprint, 'Scam report', body, caseNote);
    } catch (err) {
      if (err instanceof SupportError && err.code === SUPPORT_SAFETY_KEY_REUSED) {
        const won = await first();
        if (won) return won;
      }
      throw err;
    }
  }

  async mine(userId: string): Promise<SupportSafetyAcknowledgement[]> {
    return (await this.book.listByUser(userId, SAFETY_LIST_MAX)).map(acknowledgementOf);
  }

  private async acknowledge(
    userId: string,
    kind: SupportSafetyCaseKind,
    requestKey: string,
    fingerprint: string,
    subject: string,
    body: string,
    caseNote: string | null = null,
  ): Promise<SupportSafetyAcknowledgement> {
    const prior = await this.book.find(userId, kind, requestKey);
    if (prior) return this.same(prior, fingerprint);
    let ticket: SupportTicket;
    try {
      ticket = await this.desk.createTicket({ userId, category: kind, subject, body, clientRequestId: `safety:${kind}:${requestKey}` });
    } catch (err) {
      if (err instanceof SupportError && err.code === 'support.idempotency_conflict')
        throw new SupportError('this request key was already used with different words', SUPPORT_SAFETY_KEY_REUSED);
      throw err;
    }
    const at = this.now();
    const days = kind === 'complaint' ? this.complaintResponseDays : null;
    const written = await this.book.put({
      id: randomUUID(),
      userId,
      kind,
      requestKey,
      ticketId: ticket.id,
      reference: referenceOf(kind, ticket.id),
      fingerprint,
      responseLimitDays: days,
      responseDueAt: days === null ? null : new Date(at.getTime() + days * DAY_MS).toISOString(),
      acknowledgedAt: at.toISOString(),
      caseNote: kind === 'scam' ? caseNote : null,
    });
    return this.same(written, fingerprint);
  }

  private same(row: StoredSafetyCase, fingerprint: string): SupportSafetyAcknowledgement {
    if (row.fingerprint !== fingerprint)
      throw new SupportError('this request key was already used with different words', SUPPORT_SAFETY_KEY_REUSED);
    return acknowledgementOf(row);
  }
}
