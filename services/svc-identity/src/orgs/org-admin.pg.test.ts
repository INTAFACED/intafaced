import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createOrgRouter } from '../org-router.js';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from '../auth/auth-service.js';
import { RankService } from '../rank/rank-service.js';
import { removeOrgMember } from './org-admin.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-org-admin-pg-test-signing-secret',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('org admin (Postgres unavailable)', () => {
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
  const unique = () => `oa${process.pid}${++counter}`;
  const register = () => {
    const handle = unique();
    return auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
  };
  const history = (orgId: string) =>
    db.sql<
      Array<{ kind: string; actor_id: string; subject_id: string | null; before: string | null; after: string | null }>
    >`SELECT kind, actor_id, subject_id, before, after FROM organization_history WHERE org_id = ${orgId} ORDER BY at`;

  beforeEach(async () => {
    bus.reset();
    await db.truncateAll();
    await rank.seedTiers();
  });

  afterAll(async () => {
    await db.drop();
  });

  const seat = (orgId: string, userId: string, role: string) =>
    db.sql`INSERT INTO organization_members (org_id, user_id, role) VALUES (${orgId}, ${userId}, ${role})`;

  async function orgWithTrader() {
    const admin = await register();
    const trader = await register();
    const org = { id: randomUUID() };
    await db.sql`INSERT INTO organizations (id, name, created_by) VALUES (${org.id}, 'TEST Desk', ${admin.userId})`;
    await seat(org.id, admin.userId, 'admin');
    await seat(org.id, trader.userId, 'trader');
    return { admin, trader, org };
  }
  const membersOf = async (orgId: string) =>
    (await db.sql<Array<{ user_id: string }>>`SELECT user_id FROM organization_members WHERE org_id = ${orgId}`).map((m) => m.user_id);

  describe('organisation reads and upkeep (I-account-lifecycle-05)', () => {
    it('an admin removes a member in one step with a history row', async () => {
      const { admin, trader, org } = await orgWithTrader();
      await db.sql`INSERT INTO org_developer_roles (org_id, user_id, role, updated_by) VALUES (${org.id}, ${trader.userId}, 'keys_admin', ${admin.userId})`;
      expect(await removeOrgMember(db.sql, admin.userId, org.id, trader.userId)).toEqual({
        orgId: org.id,
        userId: trader.userId,
        removed: true,
      });
      expect(await membersOf(org.id)).toEqual([admin.userId]);
      expect(await history(org.id)).toEqual([
        { kind: 'member_removed', actor_id: admin.userId, subject_id: trader.userId, before: 'trader', after: null },
      ]);
      await expect(removeOrgMember(db.sql, admin.userId, org.id, trader.userId)).rejects.toMatchObject({ code: 'org.member_not_found' });
      expect(await db.sql`SELECT 1 FROM org_developer_roles WHERE org_id = ${org.id} AND user_id = ${trader.userId}`).toHaveLength(0);
    });

    it('a member may leave; a non-admin cannot remove someone else; a non-member is refused', async () => {
      const { admin, trader, org } = await orgWithTrader();
      const other = await register();
      await seat(org.id, other.userId, 'auditor');
      await expect(removeOrgMember(db.sql, trader.userId, org.id, other.userId)).rejects.toMatchObject({ code: 'org.not_admin' });
      const outsider = await register();
      await expect(removeOrgMember(db.sql, outsider.userId, org.id, trader.userId)).rejects.toMatchObject({
        code: 'org.membership_denied',
      });
      await expect(removeOrgMember(db.sql, admin.userId, randomUUID(), trader.userId)).rejects.toMatchObject({ code: 'org.not_found' });
      expect(await removeOrgMember(db.sql, trader.userId, org.id, trader.userId)).toMatchObject({ removed: true });
      expect((await history(org.id)).map((h) => h.kind)).toEqual(['member_removed']);
    });

    it('refuses removing the only admin, in any letter case of the id', async () => {
      const { admin, org } = await orgWithTrader();
      await expect(removeOrgMember(db.sql, admin.userId, org.id, admin.userId.toUpperCase())).rejects.toMatchObject({
        code: 'org.last_admin',
      });
      expect(await membersOf(org.id)).toContain(admin.userId);
    });

    it('two admins removing each other at once leave one admin', async () => {
      const { admin, org } = await orgWithTrader();
      const second = await register();
      await seat(org.id, second.userId, 'admin');
      const results = await Promise.allSettled([
        removeOrgMember(db.sql, admin.userId, org.id, second.userId),
        removeOrgMember(db.sql, second.userId, org.id, admin.userId),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const [admins] = await db.sql<
        Array<{ n: string }>
      >`SELECT count(*)::text AS n FROM organization_members WHERE org_id = ${org.id} AND role = 'admin'`;
      expect(admins!.n).toBe('1');
    });

    it('maps refusals to tRPC codes through the router', async () => {
      const { admin, trader, org } = await orgWithTrader();
      const outsider = await register();
      const caller = async (userId: string, sessionId: string) => {
        const { token } = await issueAccessToken(
          { userId, sessionId, scopes: ['identity:read', 'identity:write'], tier: 'none', mfa: false },
          tokenConfig,
        );
        const context: Context = {
          principal: await verifyAccessToken(token, tokenConfig),
          service: null,
          region: 'DE',
          requestId: 'org-admin',
        };
        return createOrgRouter(db.sql).createCaller(context);
      };
      const asAdmin = await caller(admin.userId, admin.sessionId);
      expect((await asAdmin.listOrgs()).orgs).toHaveLength(1);
      await expect(asAdmin.removeOrgMember({ orgId: org.id, memberId: admin.userId })).rejects.toMatchObject({
        code: 'CONFLICT',
        message: expect.stringContaining('org.last_admin'),
      });
      const asOutsider = await caller(outsider.userId, outsider.sessionId);
      expect((await asOutsider.listOrgs()).orgs).toEqual([]);
      await expect(asOutsider.removeOrgMember({ orgId: org.id, memberId: trader.userId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      const asTrader = await caller(trader.userId, trader.sessionId);
      await expect(asTrader.removeOrgMember({ orgId: org.id, memberId: admin.userId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(asAdmin.removeOrgMember({ orgId: randomUUID(), memberId: trader.userId })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });
}
