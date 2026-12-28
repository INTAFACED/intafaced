import type { SupportCaseFile, SupportEscalationReason, SupportTicketCategory, SupportTicketStatus } from '@intafaced/contracts';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { PostgresSupportStore, type SetStatusResult } from './store.js';
import { createSupportDatabase } from './support-database.testkit.js';

const USER = '11111111-1111-4111-8111-111111111111';
const OP = '33333333-3333-4333-8333-333333333333';

let db: TestDatabase | undefined;
let sql: postgres.Sql;

function caseFile(ticketId: string, reason: SupportEscalationReason): SupportCaseFile {
  return {
    ticketId,
    escalatedBy: OP,
    reason,
    citations: [
      {
        kind: 'kb_article',
        ref: 'kb-account-access',
        digest: 'a'.repeat(64),
        readAt: '2026-08-09T10:00:00.000Z',
      },
    ],
    grounding: { status: 'unread', reason: 'plane_dark' },
    summary: `Escalating ${reason}.`,
    createdAt: '2026-08-09T10:00:00.000Z',
  };
}

async function openTicket(category: SupportTicketCategory): Promise<string> {
  const ticket = await new PostgresSupportStore(sql).createTicket({
    userId: USER,
    category,
    subject: 'S',
    body: 'B',
  });
  return ticket.id;
}

function escalate(ticketId: string, reason: SupportEscalationReason) {
  return new PostgresSupportStore(sql).putCaseFileWithEscalated({
    caseFile: caseFile(ticketId, reason),
    actorId: OP,
    note: `reason:${reason} citations:1`,
  });
}

function setStatus(ticketId: string, status: SupportTicketStatus, note?: string): Promise<SetStatusResult> {
  return new PostgresSupportStore(sql).setStatus({
    ticketId,
    status,
    operatorId: OP,
    note: note ?? null,
  });
}

async function ticketStatus(ticketId: string): Promise<string | undefined> {
  const rows = await sql<{ status: string }[]>`SELECT status FROM support.tickets WHERE id = ${ticketId}`;
  return rows[0]?.status;
}

async function statusChanges(ticketId: string): Promise<number> {
  const rows = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM support.ticket_events
    WHERE ticket_id = ${ticketId} AND kind = 'status_changed'
  `;
  return Number(rows[0]?.n ?? 0);
}

async function reasons(ticketId: string): Promise<string[]> {
  const rows = await sql<{ reason: string }[]>`
    SELECT reason FROM support.case_files
    WHERE ticket_id = ${ticketId}
    ORDER BY created_at ASC, id ASC
  `;
  return rows.map((row) => row.reason);
}

async function seesLockWait(_timeoutMs: number): Promise<boolean> {
  for (let i = 0; i < 2_000; i += 1) {
    const rows = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND wait_event_type = 'Lock'
    `;
    if (Number(rows[0]?.n ?? 0) > 0) return true;
  }
  return false;
}

beforeAll(async () => {
  db = await createSupportDatabase();
  sql = db.sql;
});

afterAll(async () => {
  await db?.drop();
});

describe('L1245 setStatus rechecks settlement under the ticket lock', () => {
  it('refuses resolved and closed after money_request even when a later file is technical', async () => {
    const live = await sql<{ db: string }[]>`SELECT current_database() AS db`;
    expect(live[0]?.db).toBe(db!.database);
    expect(live[0]?.db).not.toBe('intafaced_test');

    for (const status of ['resolved', 'closed'] as const) {
      const ticketId = await openTicket('account');
      expect((await escalate(ticketId, 'money_request')).status, status).toBe('ok');
      expect((await escalate(ticketId, 'technical')).status, status).toBe('ok');
      expect(await reasons(ticketId), status).toEqual(['money_request', 'technical']);
      const latest = await new PostgresSupportStore(sql).latestCaseFile(ticketId);
      expect(latest?.reason, status).toBe('technical');
      expect(latest, status).not.toHaveProperty('amount');

      let thrown: unknown;
      let result: SetStatusResult | undefined;
      try {
        result = await setStatus(ticketId, status);
      } catch (err) {
        thrown = err;
      }
      expect(thrown, status).toBeUndefined();
      expect(result, status).toEqual({ status: 'refuse', reason: 'settle' });
      expect(await ticketStatus(ticketId), status).toBe('open');
      expect(await statusChanges(ticketId), status).toBe(0);
    }

    const amount = await sql<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'support' AND table_name = 'case_files' AND column_name = 'amount'
    `;
    expect(amount).toHaveLength(0);
    const ledger = await sql<{ nspname: string }[]>`
      SELECT nspname FROM pg_namespace WHERE nspname = 'ledger'
    `;
    expect(ledger).toHaveLength(0);
  });

  it('refuses resolve when a money_request case file commits while setStatus waits on the ticket', async () => {
    const ticketId = await openTicket('account');
    const holder = postgres(db!.url, { infer: true, max: 1, onnotice: () => undefined });
    let allow = (): void => undefined;
    const release = new Promise<void>((resolve) => {
      allow = resolve;
    });
    let markLocked = (): void => undefined;
    const lockHeld = new Promise<void>((resolve) => {
      markLocked = resolve;
    });

    const holding = holder.begin(async (tx) => {
      await tx`SELECT status FROM support.tickets WHERE id = ${ticketId} FOR SHARE`;
      markLocked();
      await release;
    });

    let moving: Promise<SetStatusResult> | undefined;
    try {
      await lockHeld;
      moving = setStatus(ticketId, 'resolved');
      const sawWait = await seesLockWait(5_000);
      const filed = await new PostgresSupportStore(sql).putCaseFile(caseFile(ticketId, 'money_request'));
      expect(filed.reason).toBe('money_request');
      expect(filed).not.toHaveProperty('amount');
      allow();
      let thrown: unknown;
      let result: SetStatusResult | undefined;
      try {
        result = await moving;
      } catch (err) {
        thrown = err;
      }
      await holding;
      expect(sawWait, 'setStatus did not wait on the ticket lock').toBe(true);
      expect(thrown, 'raced money_request threw instead of refusing').toBeUndefined();
      expect(result).toEqual({ status: 'refuse', reason: 'settle' });
      expect(await ticketStatus(ticketId)).toBe('open');
      expect(await statusChanges(ticketId)).toBe(0);
      expect(await reasons(ticketId)).toEqual(['money_request']);
    } finally {
      allow();
      await moving?.catch(() => undefined);
      await holding.catch(() => undefined);
      await holder.end({ timeout: 5 });
    }
  }, 15_000);
});
