import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from '../auth/auth-service.js';
import { RankService } from '../rank/rank-service.js';
import { acceptOrgInvite, addOrgMember, createOrg, grantOrgRole } from './org-service.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-org-last-admin-pg-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('org last admin (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig);
  await rank.seedTiers();

  let counter = 0;
  const unique = () => `o${process.pid}${++counter}`;
  const register = () => {
    const handle = unique();
    return auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
  };

  beforeEach(async () => {
    bus.reset();
    await db.truncateAll();
    await rank.seedTiers();
  });

  afterAll(async () => {
    await db.drop();
  });

  const untilQueuedBehind = (holder: number, waiting: number): Promise<void> =>
    vi.waitFor(
      async () => {
        const [row] = await db.sql<Array<{ n: number }>>`
          WITH RECURSIVE queue(pid) AS (
            SELECT ${holder}::int
            UNION
            SELECT a.pid FROM pg_stat_activity a JOIN queue q ON q.pid = ANY(pg_blocking_pids(a.pid))
          )
          SELECT (count(*) - 1)::int AS n FROM queue`;
        expect(row?.n).toBeGreaterThanOrEqual(waiting);
      },
      { timeout: 5_000 },
    );

  const seatTrader = async (actorId: string, orgId: string, userId: string) => {
    await addOrgMember(db.sql, actorId, orgId, userId, 'trader');
    await acceptOrgInvite(db.sql, userId, orgId);
  };

  describe('grantOrgRole never leaves an organization without an admin', () => {
    it('keeps an admin when two admins demote each other at the same time', async () => {
      const owner = await register();
      const second = await register();
      const org = await createOrg(db.sql, owner.userId, 'Race desk');
      await seatTrader(owner.userId, org.id, second.userId);
      await db.sql`UPDATE organization_members SET role = 'admin' WHERE org_id = ${org.id} AND user_id = ${second.userId}`;

      const results = await Promise.allSettled([
        grantOrgRole(db.sql, owner.userId, org.id, second.userId, 'trader'),
        grantOrgRole(db.sql, second.userId, org.id, owner.userId, 'trader'),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const admins = await db.sql<Array<{ user_id: string }>>`
        SELECT user_id FROM organization_members WHERE org_id = ${org.id} AND role = 'admin'`;
      expect(admins).toHaveLength(1);
    });

    it('refuses a stale actor whose admin seat was taken away after the first check (org.not_admin)', async () => {
      const a = await register();
      const b = await register();
      const c = await register();
      const org = await createOrg(db.sql, a.userId, 'Stale actor desk');
      for (const m of [b, c]) {
        await seatTrader(a.userId, org.id, m.userId);
        await db.sql`UPDATE organization_members SET role = 'admin' WHERE org_id = ${org.id} AND user_id = ${m.userId}`;
      }
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let locked!: (pid: number) => void;
      const lockHolder = new Promise<number>((r) => (locked = r));
      const other = db.sql.begin(async (tx) => {
        await tx`SELECT user_id FROM organization_members WHERE org_id = ${org.id} AND role = 'admin' FOR UPDATE`;
        await tx`UPDATE organization_members SET role = 'trader' WHERE org_id = ${org.id} AND user_id = ${b.userId}`;
        locked((await tx<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid);
        await gate;
      });
      const holderPid = await lockHolder;
      const stale = grantOrgRole(db.sql, b.userId, org.id, c.userId, 'trader');
      await untilQueuedBehind(holderPid, 1);
      release();
      await Promise.all([other, expect(stale).rejects.toMatchObject({ code: 'org.not_admin' })]);
      const [seat] = await db.sql<Array<{ role: string }>>`
        SELECT role FROM organization_members WHERE org_id = ${org.id} AND user_id = ${c.userId}`;
      expect(seat?.role).toBe('admin');
    });
  });
}
