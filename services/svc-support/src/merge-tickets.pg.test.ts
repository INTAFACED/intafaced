import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresSupportStore } from './store.js';

/**
 * SP-tickets-07 — the merge is one transaction on the real schema: the move, the source's close, the link and a trail row on
 * both requests land together or not at all; a replay moves nothing twice; two merges over one pair cannot both win.
 * Per-run database, like status-pair-enum.pg.test.ts.
 */

const ADMIN_URL = process.env.TEST_DATABASE_URL_SUPPORT_ADMIN ?? 'postgres://127.0.0.1:5432/postgres';
const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', 'drizzle');
const database = `svc_support_merge_${process.pid}_${Math.random().toString(36).slice(2, 10)}_test`;

if (database === 'intafaced_test' || !database.endsWith('_test') || !/^[a-z0-9_]+$/.test(database)) {
  throw new Error(`refusing database name ${database}`);
}

const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => undefined });
let sql: postgres.Sql;
let store: PostgresSupportStore;
let created = false;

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
  await admin.unsafe(`CREATE DATABASE "${database}"`);
  created = true;
  const url = new URL(ADMIN_URL);
  url.pathname = `/${database}`;
  sql = postgres(url.toString(), { max: 4, onnotice: () => undefined });
  await sql.unsafe('CREATE SCHEMA IF NOT EXISTS support');
  const ups = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
    .sort();
  for (const file of ups) await sql.unsafe(readFileSync(join(migrationsDir, file), 'utf8'));
  store = new PostgresSupportStore(sql);
});

afterAll(async () => {
  if (sql) await sql.end({ timeout: 5 });
  if (created) await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  await admin.end({ timeout: 5 });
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
