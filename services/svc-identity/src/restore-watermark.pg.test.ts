import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, afterAll } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from './fixture-truncate.testkit.js';
import { readIdentityWatermark } from './restore-watermark.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('identity restore watermark (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_restore_wm',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('identity restore watermark (real Postgres)', () => {
    it('moves the position, the digest and lastWriteAt when a row is written, and is back once the write is rolled back', async () => {
      const before = await readIdentityWatermark(db.sql, new Date('2026-06-01T00:00:00.000Z'), db.schema);
      const ROLLBACK = new Error('rollback');
      let inside: Awaited<ReturnType<typeof readIdentityWatermark>> | undefined;
      await db.sql
        .begin(async (tx) => {
          await tx`INSERT INTO users (handle, email, password_hash) VALUES ('wm_user', 'wm@example.com', 'x')`;
          inside = await readIdentityWatermark(tx as unknown as typeof db.sql, new Date('2026-06-01T00:00:00.000Z'), db.schema);
          throw ROLLBACK;
        })
        .catch((err: unknown) => {
          if (err !== ROLLBACK) throw err;
        });
      expect(BigInt(inside!.position)).toBeGreaterThan(BigInt(before.position));
      expect(inside!.integrity).not.toBe(before.integrity);
      expect(inside!.lastWriteAt).not.toBeNull();
      const [dbNow] = await db.sql<Array<{ now: Date }>>`SELECT now() AS now`;
      expect(Date.parse(inside!.lastWriteAt!)).toBeLessThanOrEqual(dbNow!.now.getTime() + 1000);
      const after = await readIdentityWatermark(db.sql, new Date('2026-06-01T00:00:00.000Z'), db.schema);
      expect(after.position).toBe(before.position);
      expect(after.integrity).toBe(before.integrity);
    });

    it("leaves out the restore's own approval requests, and counts every other approval", async () => {
      const approval = (id: string, actionType: string) => db.sql`
        INSERT INTO action_approvals (approval_id, action_type, target_service, target_id, expected_version, payload_hash,
                                      requester_id, policy_version, operation_id, status, created_at, expires_at)
        VALUES (${id}, ${actionType}, 'svc-ops', 'run-1', '1', 'h', 'founder-a', 'v1', ${id}, 'PENDING', now(), now() + interval '1 hour')`;
      const before = await readIdentityWatermark(db.sql, new Date('2026-06-01T00:00:00.000Z'), db.schema);
      await approval('appr_wm_restore', 'ops.restore.record');
      const restoring = await readIdentityWatermark(db.sql, new Date('2026-06-01T00:00:00.000Z'), db.schema);
      expect({ ...restoring, readAt: '' }).toEqual({ ...before, readAt: '' });
      await approval('appr_wm_freeze', 'identity.account.freeze');
      const freezing = await readIdentityWatermark(db.sql, new Date('2026-06-01T00:00:00.000Z'), db.schema);
      expect(BigInt(freezing.position)).toBe(BigInt(before.position) + 1n);
      expect(freezing.integrity).not.toBe(before.integrity);
      expect(Date.parse(freezing.lastWriteAt!)).toBeGreaterThan(Date.parse(before.lastWriteAt!));
      await db.sql`UPDATE action_approvals SET status = 'REVOKED' WHERE approval_id = 'appr_wm_freeze'`;
      const revoked = await readIdentityWatermark(db.sql, new Date('2026-06-01T00:00:00.000Z'), db.schema);
      expect(revoked.position).toBe(freezing.position);
      expect(revoked.integrity).not.toBe(freezing.integrity);
      await db.sql`INSERT INTO action_approval_votes (approval_id, approver_id, approved_at) VALUES ('appr_wm_restore', 'founder-b', now() + interval '1 minute')`;
      const ownVote = await readIdentityWatermark(db.sql, new Date('2026-06-01T00:00:00.000Z'), db.schema);
      expect({ ...ownVote, readAt: '' }).toEqual({ ...revoked, readAt: '' });
      await db.sql`INSERT INTO action_approval_votes (approval_id, approver_id, approved_at) VALUES ('appr_wm_freeze', 'founder-b', now() + interval '1 minute')`;
      const voted = await readIdentityWatermark(db.sql, new Date('2026-06-01T00:00:00.000Z'), db.schema);
      expect(BigInt(voted.position)).toBe(BigInt(revoked.position) + 1n);
      expect(Date.parse(voted.lastWriteAt!)).toBeGreaterThan(Date.parse(revoked.lastWriteAt!));
    });
  });
}
