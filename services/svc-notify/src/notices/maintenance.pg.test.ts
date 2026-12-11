import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertTestDatabase, postgresAvailable } from '@intafaced/db';
import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { PostgresCommandLog } from '../preferences/account.pg.js';
import { NoticeBoard, type NoticeApprovalConsumer } from './board.js';
import { PostgresNoticeStore } from './board.pg.js';
import { SqlMaintenanceStore } from './maintenance.pg.js';

const URL = process.env.TEST_DATABASE_URL_NOTIFY ?? process.env.TEST_DATABASE_URL;
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const AUTHOR = 'de5c0000-3333-4333-8333-333333333333';
const APPROVER = 'de5c0000-4444-4444-8444-444444444444';

const available = URL ? await postgresAvailable(URL) : false;
const client: Sql | null = URL && available ? postgres(URL, { max: 4, onnotice: () => undefined }) : null;

class Approvals implements NoticeApprovalConsumer {
  async consume(input: ActionApprovalConsumeInput): Promise<ActionApproval> {
    return {
      approvalId: input.approvalId,
      actionType: 'notify.notice.publish',
      targetService: input.targetService,
      targetId: input.targetId,
      expectedVersion: input.expectedVersion,
      payloadHash: input.payloadHash,
      requesterId: AUTHOR,
      approverId: APPROVER,
      policyVersion: 'v1',
      createdAt: '2026-10-23T00:00:00.000Z',
      expiresAt: '2026-10-23T01:00:00.000Z',
      status: 'CONSUMED',
      operationId: input.operationId,
    };
  }
}

async function cleanup(sql: Sql): Promise<void> {
  const mine = sql`SELECT id FROM notify.notices WHERE author_id = ${AUTHOR}`;
  await sql`DELETE FROM notify.maintenance_reminders WHERE notice_id IN (${mine})`;
  await sql`DELETE FROM notify.maintenance_moves WHERE notice_id IN (${mine})`;
  await sql`ALTER TABLE notify.notices DISABLE TRIGGER notice_published_immutable`;
  try {
    await sql`DELETE FROM notify.notice_approval_uses WHERE publisher_id = ${AUTHOR}`;
    await sql`DELETE FROM notify.notices WHERE author_id = ${AUTHOR}`;
    await sql`DELETE FROM notify.preference_commands WHERE user_id = ${AUTHOR}`;
  } finally {
    await sql`ALTER TABLE notify.notices ENABLE TRIGGER notice_published_immutable`;
  }
}

beforeAll(async () => {
  if (!client) return;
  const name = await client<{ db: string }[]>`SELECT current_database() AS db`;
  if (name[0]?.db !== 'test') await assertTestDatabase(client, 'svc-notify maintenance.pg.test');
  for (const file of readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
    .sort()) {
    await client.unsafe(readFileSync(join(migrationsDir, file), 'utf8')).catch(() => undefined);
  }
  await cleanup(client);
});

afterAll(async () => {
  if (!client) return;
  await cleanup(client).catch(() => undefined);
  await client.end({ timeout: 1 }).catch(() => undefined);
});

if (!available) {
} else
  describe('maintenance lifecycle on Postgres', () => {
    const run = Date.now().toString(36);
    let n = 0;
    const T0 = Date.now();
    const clock = { at: T0 };
    const now = () => new Date(clock.at);
    const store = () => new SqlMaintenanceStore(client!);
    const board = () =>
      new NoticeBoard(
        new PostgresNoticeStore(client!),
        new Approvals(),
        new PostgresCommandLog(client!),
        now,
        async () => [],
        async () => undefined,
        (ids) => store().closedAmong(ids),
      );
    const publish = async (startInMinutes: number, reminderOffsets: number[] = []) => {
      n += 1;
      const b = board();
      const draft = await b.draft(AUTHOR, {
        kind: 'maintenance',
        title: `TEST pg maintenance ${run}-${n}`,
        body: 'TEST',
        startsAt: new Date(T0 + startInMinutes * 60_000).toISOString(),
        endsAt: new Date(T0 + (startInMinutes + 60) * 60_000).toISOString(),
        reminderOffsets,
        clientRequestId: `pg-m-${run}-${n}`,
      });
      return b.publish(AUTHOR, {
        id: draft.id,
        clientRequestId: `pg-mp-${run}-${n}`,
        approvalId: `pg-ma-${run}-${n}`,
        operationId: `o-${n}`,
      });
    };

    it('a maintenance window may name one market (J-cex-spot-14 #5): the table takes it, and another unknown name is still refused', async () => {
      n += 1;
      const b = board();
      const startsAt = new Date(T0 + 61 * 60_000).toISOString();
      const draft = await b.draft(AUTHOR, {
        kind: 'maintenance',
        title: `TEST pg market maintenance ${run}-${n}`,
        body: 'TEST',
        startsAt,
        components: ['market-btc-usdc'],
        clientRequestId: `pg-mm-${run}-${n}`,
      });
      const published = await b.publish(AUTHOR, {
        id: draft.id,
        clientRequestId: `pg-mmp-${run}-${n}`,
        approvalId: `pg-mma-${run}-${n}`,
        operationId: `o-mm-${n}`,
      });
      const [row] = await client!<{ components: string[] }[]>`SELECT components FROM notify.notices WHERE id = ${published.id}`;
      expect(row?.components).toEqual(['market-btc-usdc']);
      const unpublished = await b.draft(AUTHOR, {
        kind: 'maintenance',
        title: `TEST pg market maintenance draft ${run}-${n}`,
        body: 'TEST',
        startsAt,
        components: ['market-eth-usdc'],
        clientRequestId: `pg-mmd-${run}-${n}`,
      });
      await expect(client!`UPDATE notify.notices SET components = '{not-on-the-page}' WHERE id = ${unpublished.id}`).rejects.toThrow(
        /notice_component_unknown/,
      );
      await expect(
        b.draft(AUTHOR, {
          kind: 'maintenance',
          title: `TEST pg unknown component ${run}-${n}`,
          body: 'TEST',
          startsAt,
          components: ['not-on-the-page'],
          clientRequestId: `pg-mu-${run}-${n}`,
        }),
      ).rejects.toMatchObject({ code: 'notify.notice_component_unknown' });
    });




  });
