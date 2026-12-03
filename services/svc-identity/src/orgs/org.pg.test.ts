import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from '../auth/auth-service.js';
import { developerTeam } from '../auth/developer-team.js';
import { RankService } from '../rank/rank-service.js';
import {
  acceptOrgInvite,
  addOrgMember,
  assertOrgActor,
  assertOrgPlace,
  assertOrgRisk,
  createOrg,
  declineOrgInvite,
  grantOrgRole,
  listOrgInvites,
} from './org-service.js';
import { getOrg, listOrgs, removeOrgMember } from './org-admin.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-org-pg-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('orgs (Postgres unavailable)', () => {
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

  describe('orgs against Postgres', () => {
    it('admin vs trader vs auditor: trader cannot add; auditor cannot place; missing role refuses', async () => {
      const ownerA = await register();
      const ownerB = await register();
      const trader = await register();
      const auditor = await register();
      const extra = await register();

      const orgA = await createOrg(db.sql, ownerA.userId, 'Desk A');
      const orgB = await createOrg(db.sql, ownerB.userId, 'Desk B');
      await addOrgMember(db.sql, ownerA.userId, orgA.id, trader.userId, 'trader');
      await acceptOrgInvite(db.sql, trader.userId, orgA.id);
      await addOrgMember(db.sql, ownerA.userId, orgA.id, auditor.userId, 'auditor');
      await acceptOrgInvite(db.sql, auditor.userId, orgA.id);

      await expect(assertOrgActor(db.sql, trader.userId, orgA.id)).resolves.toMatchObject({
        orgId: orgA.id,
        userId: trader.userId,
        role: 'trader',
      });
      await expect(assertOrgPlace(db.sql, trader.userId, orgA.id)).resolves.toMatchObject({ role: 'trader' });
      await expect(assertOrgPlace(db.sql, ownerA.userId, orgA.id)).resolves.toMatchObject({ role: 'admin' });
      await expect(assertOrgPlace(db.sql, auditor.userId, orgA.id)).rejects.toMatchObject({
        code: 'org.place_denied',
      });
      await expect(addOrgMember(db.sql, trader.userId, orgA.id, extra.userId, 'trader')).rejects.toMatchObject({
        code: 'org.not_admin',
      });
      await expect(addOrgMember(db.sql, auditor.userId, orgA.id, extra.userId, 'trader')).rejects.toMatchObject({
        code: 'org.not_admin',
      });
      await expect(addOrgMember(db.sql, ownerA.userId, orgA.id, extra.userId, undefined)).rejects.toMatchObject({
        code: 'org.role_required',
      });
      await expect(assertOrgActor(db.sql, trader.userId, orgB.id)).rejects.toMatchObject({
        code: 'org.membership_denied',
      });
      await expect(addOrgMember(db.sql, ownerB.userId, orgA.id, extra.userId, 'trader')).rejects.toMatchObject({
        code: 'org.membership_denied',
      });
    });

    it('risk-manager can see risk, cannot place or add; second admin needs four-eyes', async () => {
      const ownerA = await register();
      const risk = await register();
      const extra = await register();
      const second = await register();
      const third = await register();

      const orgA = await createOrg(db.sql, ownerA.userId, 'Desk A');
      await addOrgMember(db.sql, ownerA.userId, orgA.id, risk.userId, 'risk-manager');
      await acceptOrgInvite(db.sql, risk.userId, orgA.id);

      await expect(assertOrgRisk(db.sql, risk.userId, orgA.id)).resolves.toMatchObject({ role: 'risk-manager' });
      await expect(assertOrgPlace(db.sql, risk.userId, orgA.id)).rejects.toMatchObject({ code: 'org.place_denied' });
      await expect(addOrgMember(db.sql, risk.userId, orgA.id, extra.userId, 'trader')).rejects.toMatchObject({
        code: 'org.not_admin',
      });
      await expect(addOrgMember(db.sql, ownerA.userId, orgA.id, extra.userId, 'admin')).rejects.toMatchObject({
        code: 'org.second_approver_required',
      });
      await expect(addOrgMember(db.sql, ownerA.userId, orgA.id, extra.userId, 'admin', ownerA.userId)).rejects.toMatchObject({
        code: 'org.self_approval',
      });
      await expect(grantOrgRole(db.sql, ownerA.userId, orgA.id, risk.userId, 'admin')).rejects.toMatchObject({
        code: 'org.second_approver_required',
      });

      await db.sql`
        INSERT INTO organization_members (org_id, user_id, role)
        VALUES (${orgA.id}, ${second.userId}, ${'admin'})
      `;
      await expect(addOrgMember(db.sql, ownerA.userId, orgA.id, third.userId, 'admin', second.userId)).resolves.toMatchObject({
        userId: third.userId,
        role: 'admin',
        status: 'pending',
      });
      // Unaccepted admin invite grants no seat until accepted.
      await expect(assertOrgActor(db.sql, third.userId, orgA.id)).rejects.toMatchObject({ code: 'org.membership_denied' });
      await expect(acceptOrgInvite(db.sql, third.userId, orgA.id)).resolves.toMatchObject({
        orgId: orgA.id,
        userId: third.userId,
        role: 'admin',
      });
      await expect(assertOrgActor(db.sql, third.userId, orgA.id)).resolves.toMatchObject({ role: 'admin' });
    });

    it('rolls back organization creation when creator membership insert fails', async () => {
      const owner = await register();
      await db.sql.unsafe(`
        CREATE OR REPLACE FUNCTION fail_org_member_insert() RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION 'forced creator membership failure';
        END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER force_fail_org_member_insert
          BEFORE INSERT ON organization_members
          FOR EACH ROW EXECUTE FUNCTION fail_org_member_insert();
      `);
      try {
        await expect(createOrg(db.sql, owner.userId, 'Rolled Back Desk')).rejects.toThrow(/forced creator membership failure/);
        const orgs = await db.sql<Array<{ id: string }>>`SELECT id FROM organizations`;
        const members = await db.sql<Array<{ org_id: string }>>`SELECT org_id FROM organization_members`;
        expect(orgs).toHaveLength(0);
        expect(members).toHaveLength(0);
      } finally {
        await db.sql.unsafe(`
          DROP TRIGGER IF EXISTS force_fail_org_member_insert ON organization_members;
          DROP FUNCTION IF EXISTS fail_org_member_insert();
        `);
      }

      const created = await createOrg(db.sql, owner.userId, 'Committed Desk');
      const members = await db.sql<Array<{ user_id: string; role: string }>>`
        SELECT user_id, role FROM organization_members WHERE org_id = ${created.id}
      `;
      expect(members).toEqual([{ user_id: owner.userId, role: 'admin' }]);
    });

    it('an org admin never reads the email of a person who did not accept the seat', async () => {
      const admin = await register();
      const stranger = await register();
      const [row] = await db.sql<Array<{ email: string }>>`SELECT email FROM users WHERE id = ${stranger.userId}`;
      const org = await createOrg(db.sql, admin.userId, 'Desk');
      await addOrgMember(db.sql, admin.userId, org.id, stranger.userId, 'trader').catch(() => undefined);
      expect(JSON.stringify(await developerTeam(db.sql, org.id, admin.userId, null))).not.toContain(row!.email);
    });

    it('seat takes effect only after acceptance; decline/cancel, duplicate invite, concurrency, and admin-approver recheck hold', async () => {
      const admin = await register();
      const secondAdmin = await register();
      const stranger = await register();
      const other = await register();
      const [strangerRow] = await db.sql<Array<{ email: string }>>`SELECT email FROM users WHERE id = ${stranger.userId}`;
      const org = await createOrg(db.sql, admin.userId, 'Consent Desk');

      // Offering a seat leaves stranger outside the org and hides their email.
      await expect(addOrgMember(db.sql, admin.userId, org.id, stranger.userId, 'trader')).resolves.toEqual({
        orgId: org.id,
        userId: stranger.userId,
        role: 'trader',
        status: 'pending',
      });
      await expect(addOrgMember(db.sql, admin.userId, org.id, stranger.userId, 'auditor')).rejects.toMatchObject({
        code: 'org.invite_pending',
      });
      expect(await listOrgs(db.sql, stranger.userId)).toEqual({ orgs: [] });
      await expect(getOrg(db.sql, stranger.userId, org.id)).rejects.toMatchObject({ code: 'org.not_found' });
      await expect(assertOrgActor(db.sql, stranger.userId, org.id)).rejects.toMatchObject({ code: 'org.membership_denied' });
      expect((await listOrgInvites(db.sql, stranger.userId)).invites).toMatchObject([
        { orgId: org.id, orgName: 'Consent Desk', role: 'trader', invitedBy: admin.userId },
      ]);
      expect(JSON.stringify(await developerTeam(db.sql, org.id, admin.userId, null))).not.toContain(strangerRow!.email);

      // Admin cannot accept on stranger's behalf (acceptOrgInvite binds to caller).
      await expect(acceptOrgInvite(db.sql, admin.userId, org.id)).rejects.toMatchObject({ code: 'org.invite_not_found' });

      // Stranger declines: invite disappears and cannot be accepted afterwards.
      await expect(declineOrgInvite(db.sql, stranger.userId, { orgId: org.id })).resolves.toEqual({
        orgId: org.id,
        userId: stranger.userId,
        declined: true,
      });
      expect((await listOrgInvites(db.sql, stranger.userId)).invites).toEqual([]);
      await expect(acceptOrgInvite(db.sql, stranger.userId, org.id)).rejects.toMatchObject({ code: 'org.invite_not_found' });

      // Re-invite and accept concurrently: exactly one acceptance succeeds; seat and email then take effect.
      await addOrgMember(db.sql, admin.userId, org.id, stranger.userId, 'trader');
      const race = await Promise.allSettled([
        acceptOrgInvite(db.sql, stranger.userId, org.id),
        acceptOrgInvite(db.sql, stranger.userId, org.id),
      ]);
      expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(race.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect((await listOrgs(db.sql, stranger.userId)).orgs).toMatchObject([{ id: org.id, role: 'trader' }]);
      expect(JSON.stringify(await developerTeam(db.sql, org.id, admin.userId, null))).toContain(strangerRow!.email);

      // Non-admin cannot cancel another user's pending invite; admin can.
      await addOrgMember(db.sql, admin.userId, org.id, other.userId, 'auditor');
      await expect(declineOrgInvite(db.sql, stranger.userId, { orgId: org.id, memberId: other.userId })).rejects.toMatchObject({
        code: 'org.not_admin',
      });
      await expect(declineOrgInvite(db.sql, admin.userId, { orgId: org.id, memberId: other.userId })).resolves.toEqual({
        orgId: org.id,
        userId: other.userId,
        declined: true,
      });

      // Pending admin invite does not count as an active admin and refuses acceptance if an approver loses admin.
      await db.sql`INSERT INTO organization_members (org_id, user_id, role) VALUES (${org.id}, ${secondAdmin.userId}, 'admin')`;
      await addOrgMember(db.sql, admin.userId, org.id, other.userId, 'admin', secondAdmin.userId);
      // Demote secondAdmin before `other` accepts: acceptance must refuse.
      await removeOrgMember(db.sql, admin.userId, org.id, secondAdmin.userId);
      await expect(acceptOrgInvite(db.sql, other.userId, org.id)).rejects.toMatchObject({
        code: 'org.second_approver_not_admin',
      });
      // And while `other` only holds a pending admin invite, `admin` is still the last active admin and cannot be demoted.
      await expect(grantOrgRole(db.sql, admin.userId, org.id, admin.userId, 'trader')).rejects.toMatchObject({
        code: 'org.last_admin',
      });
    });
  });
}
