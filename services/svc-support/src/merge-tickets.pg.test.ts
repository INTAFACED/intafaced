import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { PostgresSupportStore } from './store.js';
import { createSupportDatabase } from './support-database.testkit.js';

let db: TestDatabase | undefined;
let sql: postgres.Sql;
let store: PostgresSupportStore;

const OP = '33333333-3333-4333-8333-333333333333';

async function ticket(userId: string, status = 'open'): Promise<string> {
  const rows = await sql<{ id: string }[]>`
    INSERT INTO support.tickets (user_id, category, subject, body, status) VALUES (${userId}, 'account', 'dup', 'body', ${status})
    RETURNING id
  `;
  await sql`
    INSERT INTO support.ticket_events (ticket_id, sequence, kind, actor_id, actor_role) VALUES (${rows[0]!.id}, 1, 'opened', ${userId}, 'user')
  `;
  return rows[0]!.id;
}

beforeAll(async () => {
  db = await createSupportDatabase();
  sql = db.sql;
  store = new PostgresSupportStore(sql);
});

afterAll(async () => {
  await db?.drop();
});

describe('mergeTickets on the real schema', () => {
  it('refuses a source with a money_request case file as a settlement and changes nothing (#10353)', async () => {
    const src = await ticket('merge-user-m');
    const win = await ticket('merge-user-m');
    await sql`
      INSERT INTO support.case_files (ticket_id, escalated_by, reason, citations, grounding, summary)
      VALUES (
        ${src},
        ${OP},
        'money_request',
        ${sql.json([{ kind: 'kb_article', ref: 'kb-deposit-withdraw-honest', digest: 'a'.repeat(64), readAt: '2026-08-09T10:00:00.000Z' }])},
        ${sql.json({ status: 'unread', reason: 'plane_dark' })},
        'Customer asked for a payout.'
      )
    `;
    expect(await store.mergeTickets({ sourceId: src, survivorId: win, operatorId: OP, reason: 'dup' })).toEqual({
      status: 'refuse',
      reason: 'settle',
    });
    expect((await store.findById(src))?.status).toBe('open');
    expect(await store.findMergeBySource(src)).toBeNull();
    expect(await store.listEvents(src)).toHaveLength(1);
    expect(await store.listEvents(win)).toHaveLength(1);
  });
});
